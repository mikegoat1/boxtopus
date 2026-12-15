import { afterEach, describe, expect, it } from "vitest";
import { encryptSecret } from "../src/modules/woo/crypto.js";
import { reconcileAllStores, reconcileStore } from "../src/modules/woo/reconcile.js";
import { WooApiError } from "../src/modules/woo/client.js";
import { createWorld } from "./helpers/factories.js";
import { startFakeWoo } from "./helpers/fake-woo.js";
import { useTestApp } from "./helpers/app.js";
import { TEST_SECRETS_KEY } from "./test-env.js";
import { wooOrder } from "./fixtures/woo-order.js";

type Fake = Awaited<ReturnType<typeof startFakeWoo>>;
const open: Fake[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((f) => f.close()));
});

/** n distinct orders, modified one minute apart starting at `from` (UTC, no suffix like Woo's *_gmt fields). */
function orders(n: number, from = "2026-12-14T08:00:00", extra: Record<string, unknown> = {}) {
  const base = new Date(`${from}Z`).getTime();
  return Array.from({ length: n }, (_, i) => {
    const modified = new Date(base + i * 60_000).toISOString().slice(0, 19);
    return { ...wooOrder({ id: 1000 + i, number: String(1000 + i), date_modified_gmt: modified, date_created_gmt: from, customer_id: 0, billing: { first_name: "", last_name: "", email: "" }, ...extra }), date_modified_gmt: modified };
  });
}
const NOON = new Date("2026-12-14T12:00:00.000Z");

describe("reconcileStore: catching up with WooCommerce through its REST API", () => {
  const ctx = useTestApp();

  async function connect(storeId: string, siteUrl: string) {
    await ctx.db.store.update({
      where: { id: storeId },
      data: {
        externalUrl: siteUrl,
        wooConsumerKeyEnc: encryptSecret("ck_test", TEST_SECRETS_KEY, `${storeId}:consumer-key`),
        wooConsumerSecretEnc: encryptSecret("cs_test", TEST_SECRETS_KEY, `${storeId}:consumer-secret`),
      },
    });
  }
  async function fake(list: ReturnType<typeof orders>, respond?: Parameters<typeof startFakeWoo>[0] extends infer O ? (O extends { respond?: infer R } ? R : never) : never) {
    const f = await startFakeWoo({ orders: list, ...(respond && { respond }) });
    open.push(f);
    return f;
  }
  const deps = (now = NOON) => ({ db: ctx.db, secretsKey: TEST_SECRETS_KEY, allowPrivateHosts: true, now: () => now });
  const orderCount = (storeId: string) => ctx.db.order.count({ where: { storeId } });
  const store = (id: string) => ctx.db.store.findUniqueOrThrow({ where: { id } });

  it("imports every page, records the sync time, and reports what happened", async () => {
    const { storeA } = await createWorld(ctx.db);
    const woo = await fake(orders(250));
    await connect(storeA.id, woo.url);

    const result = await reconcileStore(deps(), storeA.id);
    expect(result).toMatchObject({ fetched: 250, processed: 250, skipped: 0, failed: 0, pages: 3, done: true });
    expect(await orderCount(storeA.id)).toBe(250);
    expect((await store(storeA.id)).lastSyncedAt).toEqual(NOON);
    expect(woo.requests.every((r) => r.authorization?.startsWith("Basic "))).toBe(true);
    // pulled orders are recorded as syncs, not webhooks, so they never count as "a webhook arrived"
    expect((await ctx.db.webhookEvent.findMany({ select: { topic: true } })).every((e) => e.topic === "order.synced")).toBe(true);
  });

  it("the next run asks only for what changed since, with an overlap, and applies updates without duplicating", async () => {
    const { storeA } = await createWorld(ctx.db);
    const list = orders(5);
    const woo = await fake(list);
    await connect(storeA.id, woo.url);
    await reconcileStore(deps(NOON), storeA.id);
    const eventsAfterFirst = await ctx.db.webhookEvent.count();

    // one order changed after the last sync; another sits inside the 5-minute overlap window and is fetched again
    list[1] = { ...list[1]!, status: "completed", date_modified_gmt: "2026-12-14T12:30:00" } as never;
    list[2] = { ...list[2]!, date_modified_gmt: "2026-12-14T11:57:00" } as never;
    woo.requests.length = 0;
    const second = await reconcileStore(deps(new Date("2026-12-14T13:00:00.000Z")), storeA.id);

    expect(woo.requests[0]?.query.get("modified_after")).toBe("2026-12-14T11:55:00.000Z"); // lastSyncedAt minus 5 minutes
    expect(second).toMatchObject({ fetched: 2, failed: 0, done: true });
    expect(await orderCount(storeA.id)).toBe(5);
    expect((await ctx.db.order.findFirstOrThrow({ where: { storeId: storeA.id, externalId: "1001" } })).status).toBe("COMPLETED");
    expect(await ctx.db.webhookEvent.count()).toBe(eventsAfterFirst + 2);
  });

  it("re-fetching an unchanged order is harmless: it dedupes to the event already stored", async () => {
    const { storeA } = await createWorld(ctx.db);
    const woo = await fake(orders(3));
    await connect(storeA.id, woo.url);
    await reconcileStore(deps(), storeA.id);
    await ctx.db.store.update({ where: { id: storeA.id }, data: { lastSyncedAt: null } }); // force a full re-fetch
    const again = await reconcileStore(deps(), storeA.id);
    expect(again).toMatchObject({ fetched: 3, failed: 0 });
    expect(await ctx.db.webhookEvent.count()).toBe(3);
    expect(await orderCount(storeA.id)).toBe(3);
  });

  it("does not advance the sync time when an order fails, so nothing is skipped; the rest still import", async () => {
    const { storeA } = await createWorld(ctx.db);
    const list = orders(4);
    list[2] = { ...list[2]!, total: "99999999999.99" } as never; // parses, but overflows the integer column
    const woo = await fake(list);
    await connect(storeA.id, woo.url);

    const result = await reconcileStore(deps(), storeA.id);
    expect(result).toMatchObject({ fetched: 4, processed: 3, failed: 1, done: true });
    expect(await orderCount(storeA.id)).toBe(3);
    expect((await store(storeA.id)).lastSyncedAt).toBeNull();
    expect(await ctx.db.webhookEvent.count({ where: { status: "FAILED" } })).toBe(1);
  });

  it("stops after maxPages and resumes where it left off: the sync time is the last order it handled, not now", async () => {
    const { storeA } = await createWorld(ctx.db);
    const woo = await fake(orders(250));
    await connect(storeA.id, woo.url);

    const first = await reconcileStore(deps(), storeA.id, { maxPages: 1 });
    expect(first).toMatchObject({ fetched: 100, done: false, pages: 1 });
    expect((await store(storeA.id)).lastSyncedAt).toEqual(new Date("2026-12-14T09:39:00.000Z")); // the 100th order's modified time

    const rest = await reconcileStore(deps(), storeA.id, { maxPages: 10 });
    expect(rest.done).toBe(true);
    expect(await orderCount(storeA.id)).toBe(250);
  });

  it("keeps moving forward when the overlap window alone holds more orders than the page budget (bulk imports)", async () => {
    const { storeA } = await createWorld(ctx.db);
    const at = (iso: string, i: number, id: number) => {
      const modified = new Date(new Date(`${iso}Z`).getTime() + i * 1000).toISOString().slice(0, 19);
      return { ...wooOrder({ id, number: String(id), date_modified_gmt: modified, customer_id: 0, billing: { first_name: "", last_name: "", email: "" } }), date_modified_gmt: modified };
    };
    // 150 orders inside the 5-minute overlap before the saved time (11:56:00..), then 120 genuinely newer ones.
    const inWindow = Array.from({ length: 150 }, (_, i) => at("2026-12-14T11:56:00", i, 2000 + i));
    const newer = Array.from({ length: 120 }, (_, i) => at("2026-12-14T12:00:30", i, 3000 + i));
    const woo = await fake([...inWindow, ...newer] as never);
    await connect(storeA.id, woo.url);
    await ctx.db.store.update({ where: { id: storeA.id }, data: { lastSyncedAt: NOON } });

    // A budget of ONE page that matters: the two pages that only re-read the overlap must not use it up.
    const first = await reconcileStore(deps(new Date("2026-12-14T13:00:00.000Z")), storeA.id, { maxPages: 1 });
    expect(first.done).toBe(false);
    const saved = (await store(storeA.id)).lastSyncedAt!;
    expect(saved.getTime()).toBeGreaterThan(NOON.getTime()); // moved FORWARD past the saved time, never stuck or backwards
    expect(await orderCount(storeA.id)).toBeGreaterThan(150); // got into the genuinely new orders

    // and repeated runs finish the job
    for (let i = 0; i < 5; i++) if ((await reconcileStore(deps(new Date("2026-12-14T13:00:00.000Z")), storeA.id, { maxPages: 1 })).done) break;
    expect(await orderCount(storeA.id)).toBe(270);
  });

  it("refuses a store that has no REST credentials yet", async () => {
    const { storeA } = await createWorld(ctx.db);
    await expect(reconcileStore(deps(), storeA.id)).rejects.toMatchObject({ status: 400, code: "woo_not_configured" });
    await ctx.db.store.update({ where: { id: storeA.id }, data: { externalUrl: "https://shop.example.com", wooConsumerKeyEnc: "x" } }); // key but no secret
    await expect(reconcileStore(deps(), storeA.id)).rejects.toMatchObject({ code: "woo_not_configured" });
  });

  it("leaves everything untouched when Woo refuses us, and the error never carries the credentials", async () => {
    const { storeA } = await createWorld(ctx.db);
    const woo = await fake([], (_req, res) => (res.writeHead(401).end("nope"), true));
    await connect(storeA.id, woo.url);
    const error = await reconcileStore(deps(), storeA.id).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WooApiError);
    expect(String(error)).not.toMatch(/ck_test|cs_test/);
    expect((await store(storeA.id)).lastSyncedAt).toBeNull();
    expect(await orderCount(storeA.id)).toBe(0);
  });

  it("refuses to run twice at once for the same store", async () => {
    const { storeA } = await createWorld(ctx.db);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const woo = await fake(orders(1), (_req, res) => {
      void held.then(() => res.writeHead(200, { "Content-Type": "application/json", "X-WP-TotalPages": "1" }).end("[]"));
      return true;
    });
    await connect(storeA.id, woo.url);
    const first = reconcileStore(deps(), storeA.id);
    await new Promise((r) => setTimeout(r, 100));
    await expect(reconcileStore(deps(), storeA.id)).rejects.toMatchObject({ status: 409, code: "sync_in_progress" });
    release();
    await first;
    await expect(reconcileStore(deps(), storeA.id)).resolves.toBeDefined(); // free again afterwards
  });

  it("reconcileAllStores syncs every connected store, skips unconnected ones, and one store failing does not stop the others", async () => {
    const { storeA, storeB } = await createWorld(ctx.db);
    const good = await fake(orders(2));
    const bad = await fake([], (_req, res) => (res.writeHead(500).end(), true));
    await connect(storeA.id, bad.url);
    await connect(storeB.id, good.url);
    const owner = await ctx.db.user.findFirstOrThrow();
    const third = await ctx.db.store.create({ data: { ownerId: owner.id, name: "Not connected" } });

    const results = await reconcileAllStores(deps());
    const byStore = Object.fromEntries(results.map((r) => [r.storeId, r]));
    expect(Object.keys(byStore).sort()).toEqual([storeA.id, storeB.id].sort()); // the unconnected store is not even tried
    expect(byStore[storeA.id]).toMatchObject({ ok: false });
    expect(byStore[storeB.id]).toMatchObject({ ok: true });
    expect(await orderCount(storeB.id)).toBe(2);
    expect(await orderCount(storeA.id)).toBe(0);
    expect(third.id).toBeDefined();
  });

  it("writes only into the store being synced", async () => {
    const { storeA, storeB } = await createWorld(ctx.db);
    const woo = await fake(orders(3));
    await connect(storeA.id, woo.url);
    await reconcileStore(deps(), storeA.id);
    expect(await orderCount(storeB.id)).toBe(0);
    expect((await ctx.db.customer.count({ where: { storeId: storeB.id } }))).toBe(0);
  });
});
