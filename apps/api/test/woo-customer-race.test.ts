import { describe, expect, it } from "vitest";
import { processEvent } from "../src/modules/woo/process.js";
import { createWorld } from "./helpers/factories.js";
import { useTestApp, type TestContext } from "./helpers/app.js";
import { wooOrder } from "./fixtures/woo-order.js";

type Tx = Parameters<Parameters<TestContext["db"]["$transaction"]>[0]>[0];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Deterministic race: a SIDE transaction writes a row and stays open (uncommitted). We start the code under test, wait
 * until Postgres reports it is BLOCKED on that row (pg_stat_activity wait_event_type = 'Lock'), then let the side
 * transaction commit. The code under test then hits a unique violation on exactly the row it was about to create.
 * No sleeps-and-hope: we poll for the actual lock wait.
 */
async function raceWith<T>(ctx: TestContext, side: (tx: Tx) => Promise<unknown>, run: () => Promise<T>): Promise<T> {
  let release!: () => void;
  let ready!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const sideReady = new Promise<void>((resolve) => (ready = resolve));
  const sideTx = ctx.db.$transaction(
    async (tx) => {
      await side(tx);
      ready();
      await gate;
    },
    { timeout: 30_000 },
  );
  await sideReady;
  const running = run();
  let blocked = false;
  for (let i = 0; i < 80 && !blocked; i++) {
    const [row] = await ctx.db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()`;
    blocked = (row?.n ?? 0) > 0;
    if (!blocked) await sleep(25);
  }
  release();
  await sideTx;
  const result = await running;
  // If the code under test never blocked on the side transaction, the test did not exercise the race at all.
  if (!blocked) throw new Error(`race not exercised: never observed a lock wait (result: ${JSON.stringify(result)})`);
  return result;
}

describe("concurrent events for the same customer (unique-violation races)", () => {
  const ctx = useTestApp();
  let n = 0;
  async function stored(storeId: string, payload: unknown) {
    const row = await ctx.db.webhookEvent.create({
      data: { source: "WOOCOMMERCE", externalId: `${storeId}:race-${++n}`, storeId, topic: "order.updated", payload: payload as never },
    });
    return row.id;
  }

  it("a brand-new customer created by another event at the same moment is reused, not an error", async () => {
    const { storeA } = await createWorld(ctx.db);
    const id = await stored(storeA.id, wooOrder());
    const result = await raceWith(
      ctx,
      (tx) => tx.customer.create({ data: { storeId: storeA.id, externalId: "42", email: "ada.lovelace@example.test", firstName: "Ada", lastName: "Lovelace" } }),
      () => processEvent(ctx.db, id),
    );
    expect(result).toMatchObject({ outcome: "processed" });
    expect(await ctx.db.customer.count({ where: { storeId: storeA.id } })).toBe(1);
    expect(await ctx.db.order.count({ where: { storeId: storeA.id } })).toBe(1);
  });

  it("a guest record with the same email appearing concurrently is adopted (Woo id added), not an error", async () => {
    const { storeA } = await createWorld(ctx.db);
    const id = await stored(storeA.id, wooOrder());
    const result = await raceWith(
      ctx,
      // only the email unique key can collide here: this record has no Woo id yet
      (tx) => tx.customer.create({ data: { storeId: storeA.id, email: "ada.lovelace@example.test", firstName: "Guest" } }),
      () => processEvent(ctx.db, id),
    );
    expect(result).toMatchObject({ outcome: "processed" });
    const customers = await ctx.db.customer.findMany({ where: { storeId: storeA.id } });
    expect(customers).toHaveLength(1);
    expect(customers[0]).toMatchObject({ externalId: "42", firstName: "Ada" });
  });

  it("an email change racing with another customer taking that email keeps the old email instead of failing", async () => {
    const { storeA } = await createWorld(ctx.db);
    await processEvent(ctx.db, await stored(storeA.id, wooOrder())); // customer 42 with the original email
    const moved = wooOrder({ id: 801, number: "801", billing: { first_name: "Ada", last_name: "L", email: "new@example.test", phone: "" } });
    const id = await stored(storeA.id, moved);
    const result = await raceWith(
      ctx,
      (tx) => tx.customer.create({ data: { storeId: storeA.id, externalId: "77", email: "new@example.test", firstName: "Other" } }),
      () => processEvent(ctx.db, id),
    );
    expect(result).toMatchObject({ outcome: "processed" });
    const ada = await ctx.db.customer.findFirstOrThrow({ where: { storeId: storeA.id, externalId: "42" } });
    expect(ada.email).toBe("ada.lovelace@example.test"); // did not steal the other customer's email
    expect(await ctx.db.customer.count({ where: { storeId: storeA.id } })).toBe(2);
  });

  it("leaves no half-written state when the race happens: exactly one order and one event row marked PROCESSED", async () => {
    const { storeA } = await createWorld(ctx.db);
    const id = await stored(storeA.id, wooOrder());
    await raceWith(ctx, (tx) => tx.customer.create({ data: { storeId: storeA.id, externalId: "42", email: "ada.lovelace@example.test" } }), () => processEvent(ctx.db, id));
    expect((await ctx.db.webhookEvent.findUniqueOrThrow({ where: { id } })).status).toBe("PROCESSED");
    expect((await ctx.db.order.findFirstOrThrow({ where: { storeId: storeA.id } })).customerId).not.toBeNull();
  });

  it("the same new ORDER arriving in two events at once ends as one order with the newer data", async () => {
    const { storeA } = await createWorld(ctx.db);
    const older = await stored(storeA.id, wooOrder({ status: "processing", date_modified_gmt: "2026-12-14T10:05:00" }));
    const newer = await stored(storeA.id, wooOrder({ status: "completed", date_modified_gmt: "2026-12-14T11:00:00" }));
    const [a, b] = await Promise.all([processEvent(ctx.db, older), processEvent(ctx.db, newer)]);
    expect([a.outcome, b.outcome].every((o) => o === "processed" || o === "skipped")).toBe(true); // never "failed"
    const orders = await ctx.db.order.findMany({ where: { storeId: storeA.id }, include: { items: true } });
    expect(orders).toHaveLength(1);
    expect(orders[0]?.status).toBe("COMPLETED"); // the newer one wins whichever ran first
    expect(orders[0]?.items).toHaveLength(2);
  });
});
