import { describe, expect, it } from "vitest";
import { createOrders, createWorld } from "./helpers/factories.js";
import { useTestApp } from "./helpers/app.js";

/**
 * Run an operation that the database must REFUSE and return the database's own error message.
 * Prisma wraps constraint and trigger errors (a trigger-raised exception arrives as P2003); the original
 * Postgres message sits in meta.driverAdapterError.cause.originalMessage.
 */
async function failure(operation: Promise<unknown>): Promise<string> {
  try {
    await operation;
  } catch (error) {
    const e = error as { meta?: { driverAdapterError?: { cause?: { originalMessage?: string } } }; message?: string };
    return e.meta?.driverAdapterError?.cause?.originalMessage ?? e.message ?? String(error);
  }
  throw new Error("expected the database to refuse this operation, but it succeeded");
}

/**
 * Rules enforced by Postgres itself (a CHECK and two triggers), so they hold no matter which code path
 * writes: the API, a future worker, a data fix by hand. These talk to the database directly on purpose.
 */
describe("database guards", () => {
  const ctx = useTestApp();

  const makeCustomer = (storeId: string, email: string) =>
    ctx.db.customer.create({ data: { storeId, email, firstName: "Test", lastName: "Customer" } });

  /** Orders whose customer belongs to a different store: must ALWAYS be zero. */
  const crossStoreLinks = async () => {
    const rows = await ctx.db.$queryRaw<{ n: number }[]>`
      select count(*)::int as n from orders o join customers c on c.id = o.customer_id where c.store_id <> o.store_id`;
    return rows[0]?.n;
  };

  describe("emails are stored lowercase (CHECK constraint)", () => {
    it("rejects an upper-case user email and an upper-case customer email", async () => {
      const { storeA } = await createWorld(ctx.db);
      expect(await failure(ctx.db.user.create({ data: { email: "Bob@Example.test" } }))).toMatch(/lowercase|check/i);
      expect(await failure(makeCustomer(storeA.id, "Bob@Example.test"))).toMatch(/lowercase|check/i);
      await expect(makeCustomer(storeA.id, "bob@example.test")).resolves.toBeDefined();
    });
  });

  describe("an order's customer must belong to the order's store (trigger on orders)", () => {
    it("allows a same-store customer and a guest order, and refuses another store's customer", async () => {
      const { storeA, storeB } = await createWorld(ctx.db);
      const mine = await makeCustomer(storeA.id, "mine@example.test");
      const theirs = await makeCustomer(storeB.id, "theirs@example.test");
      await createOrders(ctx.db, storeA.id, [{ number: "1" }]);
      const orderId = (await ctx.db.order.findFirstOrThrow({ where: { storeId: storeA.id } })).id;

      await expect(ctx.db.order.update({ where: { id: orderId }, data: { customerId: mine.id } })).resolves.toBeDefined();
      await expect(ctx.db.order.update({ where: { id: orderId }, data: { customerId: null } })).resolves.toBeDefined(); // guest
      expect(await failure(ctx.db.order.update({ where: { id: orderId }, data: { customerId: theirs.id } }))).toMatch(/does not belong to store/);
      expect(await crossStoreLinks()).toBe(0);
    });

    it("refuses to create an order with another store's customer, and to move an order to another store", async () => {
      const { storeA, storeB } = await createWorld(ctx.db);
      const theirs = await makeCustomer(storeB.id, "theirs@example.test");
      expect(
        await failure(
          ctx.db.order.create({
            data: { storeId: storeA.id, customerId: theirs.id, externalId: "1", number: "1", status: "PENDING", currency: "USD", subtotalCents: 1, totalCents: 1, placedAt: new Date() },
          }),
        ),
      ).toMatch(/does not belong to store/);

      const mine = await makeCustomer(storeA.id, "mine@example.test");
      await createOrders(ctx.db, storeA.id, [{ number: "2" }]);
      const order = await ctx.db.order.findFirstOrThrow({ where: { storeId: storeA.id } });
      await ctx.db.order.update({ where: { id: order.id }, data: { customerId: mine.id } });
      // Moving the order to Store B while it still points at Store A's customer would cross tenants.
      expect(await failure(ctx.db.order.update({ where: { id: order.id }, data: { storeId: storeB.id } }))).toBeTruthy();
      expect(await crossStoreLinks()).toBe(0);
    });
  });

  describe("a customer can never change store (trigger on customers)", () => {
    it("refuses to move a customer that already has orders: the loophole that would leave orders pointing across tenants", async () => {
      const { storeA, storeB } = await createWorld(ctx.db);
      const customer = await makeCustomer(storeA.id, "buyer@example.test");
      await createOrders(ctx.db, storeA.id, [{ number: "1" }, { number: "2" }]);
      await ctx.db.order.updateMany({ where: { storeId: storeA.id }, data: { customerId: customer.id } });

      expect(await failure(ctx.db.customer.update({ where: { id: customer.id }, data: { storeId: storeB.id } }))).toMatch(/immutable/);

      expect((await ctx.db.customer.findUniqueOrThrow({ where: { id: customer.id } })).storeId).toBe(storeA.id); // unchanged
      expect(await crossStoreLinks()).toBe(0);
    });

    it("is immutable even with no orders, but ordinary edits (and a no-op store update) still work", async () => {
      const { storeA, storeB } = await createWorld(ctx.db);
      const customer = await makeCustomer(storeA.id, "buyer@example.test");

      expect(await failure(ctx.db.customer.update({ where: { id: customer.id }, data: { storeId: storeB.id } }))).toMatch(/immutable/);
      await expect(ctx.db.customer.update({ where: { id: customer.id }, data: { firstName: "Renamed", phone: "555-0100" } })).resolves.toMatchObject({ firstName: "Renamed" });
      await expect(ctx.db.customer.update({ where: { id: customer.id }, data: { storeId: storeA.id } })).resolves.toBeDefined(); // same value: not a change
    });
  });
});
