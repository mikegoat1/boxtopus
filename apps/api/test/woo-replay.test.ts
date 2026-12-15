import request from "supertest";
import { describe, expect, it } from "vitest";
import { replayStoreEvents } from "../src/modules/woo/replay.js";
import { runSyncCycle } from "../src/modules/woo/scheduler.js";
import { createLogger } from "../src/logger.js";
import { TEST_SECRETS_KEY } from "./test-env.js";
import { createWorld } from "./helpers/factories.js";
import { loginAgent } from "./helpers/session.js";
import { startFakeWoo } from "./helpers/fake-woo.js";
import { TEST_ORIGIN, useTestApp } from "./helpers/app.js";
import { wooOrder } from "./fixtures/woo-order.js";

describe("replayStoreEvents: retrying events that did not get applied", () => {
  const ctx = useTestApp();
  let n = 0;
  const NOW = new Date("2026-12-14T12:00:00.000Z");
  const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

  async function stored(storeId: string, over: { status?: "RECEIVED" | "FAILED" | "PROCESSED" | "SKIPPED"; attempts?: number; receivedAt?: Date; payload?: unknown } = {}) {
    const row = await ctx.db.webhookEvent.create({
      data: { source: "WOOCOMMERCE", externalId: `${storeId}:r-${++n}`, storeId, topic: "order.updated", payload: (over.payload ?? wooOrder({ id: 5000 + n, number: String(5000 + n) })) as never, status: over.status ?? "FAILED", attempts: over.attempts ?? 1, receivedAt: over.receivedAt ?? minutesAgo(30) },
    });
    return row.id;
  }
  const status = async (id: string) => (await ctx.db.webhookEvent.findUniqueOrThrow({ where: { id } })).status;
  const replay = (storeId: string, options = {}) => replayStoreEvents({ db: ctx.db, now: () => NOW }, storeId, options);

  it("re-applies FAILED events (this store only)", async () => {
    const { storeA, storeB } = await createWorld(ctx.db);
    const mine = await stored(storeA.id);
    const theirs = await stored(storeB.id);
    expect(await replay(storeA.id)).toMatchObject({ attempted: 1, processed: 1, failed: 0 });
    expect(await status(mine)).toBe("PROCESSED");
    expect(await status(theirs)).toBe("FAILED"); // another store's event is not ours to touch
    expect(await ctx.db.order.count({ where: { storeId: storeB.id } })).toBe(0);
  });

  it("recovers events stranded in RECEIVED (stored, then the process died before applying them), but not fresh ones", async () => {
    const { storeA } = await createWorld(ctx.db);
    const stranded = await stored(storeA.id, { status: "RECEIVED", receivedAt: minutesAgo(10) });
    const fresh = await stored(storeA.id, { status: "RECEIVED", receivedAt: minutesAgo(0) }); // may be mid-processing right now
    expect(await replay(storeA.id)).toMatchObject({ attempted: 1, processed: 1 });
    expect(await status(stranded)).toBe("PROCESSED");
    expect(await status(fresh)).toBe("RECEIVED");
  });

  it("never touches events that are already PROCESSED or SKIPPED", async () => {
    const { storeA } = await createWorld(ctx.db);
    await stored(storeA.id, { status: "PROCESSED" });
    await stored(storeA.id, { status: "SKIPPED" });
    expect(await replay(storeA.id)).toMatchObject({ attempted: 0 });
  });

  it("keeps failing events failing (with a count) instead of looping, and gives up after 10 attempts", async () => {
    const { storeA } = await createWorld(ctx.db);
    const bad = await stored(storeA.id, { payload: { id: 1 }, attempts: 1 });
    const hopeless = await stored(storeA.id, { payload: { id: 2 }, attempts: 10 });
    expect(await replay(storeA.id)).toMatchObject({ attempted: 1, failed: 1, processed: 0, gaveUp: 1 });
    expect((await ctx.db.webhookEvent.findUniqueOrThrow({ where: { id: bad } })).attempts).toBe(2);
    expect((await ctx.db.webhookEvent.findUniqueOrThrow({ where: { id: hopeless } })).attempts).toBe(10); // untouched
  });

  it("respects the batch limit and works oldest first", async () => {
    const { storeA } = await createWorld(ctx.db);
    const oldest = await stored(storeA.id, { receivedAt: minutesAgo(50) });
    await stored(storeA.id, { receivedAt: minutesAgo(40) });
    await stored(storeA.id, { receivedAt: minutesAgo(30) });
    expect(await replay(storeA.id, { limit: 2 })).toMatchObject({ attempted: 2 });
    expect(await status(oldest)).toBe("PROCESSED");
    expect(await ctx.db.webhookEvent.count({ where: { status: "FAILED" } })).toBe(1);
  });
});

describe("owner endpoints: POST /stores/:storeId/woo/replay and /woo/reconcile", () => {
  const ctx = useTestApp();
  const post = (agent: Awaited<ReturnType<typeof loginAgent>>, path: string) => agent.post(path).set("Origin", TEST_ORIGIN).send({});

  it("are OWNER only", async () => {
    const { alice, bob, dave, storeA } = await createWorld(ctx.db);
    for (const action of ["replay", "reconcile"]) {
      const path = `/stores/${storeA.id}/woo/${action}`;
      expect((await post(await loginAgent(ctx.app, bob), path)).status, `${action} as staff`).toBe(403);
      expect((await post(await loginAgent(ctx.app, dave), path)).status, `${action} as non-member`).toBe(404);
      expect((await request(ctx.app).post(path).set("Origin", TEST_ORIGIN).send({})).status, `${action} anonymous`).toBe(401);
    }
    expect((await post(await loginAgent(ctx.app, alice), `/stores/${storeA.id}/woo/replay`)).status).toBe(200);
  });

  it("replay re-applies this store's failed events and reports the counts", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await ctx.db.webhookEvent.create({ data: { source: "WOOCOMMERCE", externalId: `${storeA.id}:x`, storeId: storeA.id, topic: "order.updated", payload: wooOrder() as never, status: "FAILED", attempts: 1, receivedAt: new Date(Date.now() - 3_600_000) } });
    const res = await post(await loginAgent(ctx.app, alice), `/stores/${storeA.id}/woo/replay`);
    expect(res.body).toMatchObject({ attempted: 1, processed: 1, failed: 0 });
    expect(await ctx.db.order.count({ where: { storeId: storeA.id } })).toBe(1);
  });

  it("reconcile pulls orders from the saved shop, end to end", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    const woo = await startFakeWoo({ orders: [wooOrder({ id: 1, number: "1" }) as never, wooOrder({ id: 2, number: "2" }) as never] });
    try {
      const agent = await loginAgent(ctx.app, alice);
      await agent.put(`/stores/${storeA.id}/woo`).set("Origin", TEST_ORIGIN).send({ siteUrl: woo.url, consumerKey: "ck_x", consumerSecret: "cs_y" });
      const res = await post(agent, `/stores/${storeA.id}/woo/reconcile`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ fetched: 2, processed: 2, done: true });
      expect(await ctx.db.order.count({ where: { storeId: storeA.id } })).toBe(2);
      expect((await agent.get(`/stores/${storeA.id}/woo`)).body.lastSyncedAt).not.toBeNull();
    } finally {
      await woo.close();
    }
  });

  it("reconcile says so plainly when the store is not connected, and maps a Woo failure to 502 without leaking credentials", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    const agent = await loginAgent(ctx.app, alice);
    const unconfigured = await post(agent, `/stores/${storeA.id}/woo/reconcile`);
    expect(unconfigured.status).toBe(400);
    expect(unconfigured.body.error.code).toBe("woo_not_configured");

    const woo = await startFakeWoo({ respond: (_req, res) => void res.writeHead(401).end("denied") ?? true });
    try {
      await agent.put(`/stores/${storeA.id}/woo`).set("Origin", TEST_ORIGIN).send({ siteUrl: woo.url, consumerKey: "ck_leakcheck", consumerSecret: "cs_leakcheck" });
      const res = await post(agent, `/stores/${storeA.id}/woo/reconcile`);
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe("woo_unavailable");
      expect(JSON.stringify(res.body)).not.toMatch(/leakcheck/);
    } finally {
      await woo.close();
    }
  });
});

describe("runSyncCycle (what the interval job runs)", () => {
  const ctx = useTestApp();

  it("replays stranded and failed events even for stores with no REST credentials, and never throws", async () => {
    const { storeA } = await createWorld(ctx.db);
    await ctx.db.webhookEvent.create({ data: { source: "WOOCOMMERCE", externalId: `${storeA.id}:c1`, storeId: storeA.id, topic: "order.updated", payload: wooOrder() as never, status: "RECEIVED", receivedAt: new Date(Date.now() - 600_000) } });
    await runSyncCycle({ db: ctx.db, secretsKey: TEST_SECRETS_KEY, allowPrivateHosts: true }, createLogger("silent"));
    expect(await ctx.db.order.count({ where: { storeId: storeA.id } })).toBe(1);
    expect((await ctx.db.webhookEvent.findFirstOrThrow()).status).toBe("PROCESSED");
  });
});
