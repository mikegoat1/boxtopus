import { OrderStatus, Role } from "@boxtopus/db";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { addItems, addMember, createOrders, createStore, createWorld } from "./helpers/factories.js";
import { loginAgent, type Agent } from "./helpers/session.js";
import { useTestApp } from "./helpers/app.js";

interface ListedOrder {
  id: string;
  number: string;
  status: string;
  placedAt: string;
  customer: { name: string | null; email: string | null };
  totalCents: number;
  currency: string;
}
interface ListBody {
  orders: ListedOrder[];
  nextCursor: string | null;
}

const NO_SUCH_ORDER = "00000000-0000-7000-8000-00000000beef";

describe("orders: list, filter, paginate", () => {
  const ctx = useTestApp();

  const list = async (agent: Agent, storeId: string, query = ""): Promise<{ status: number; body: ListBody }> => {
    const res = await agent.get(`/stores/${storeId}/orders${query}`);
    return { status: res.status, body: res.body as ListBody };
  };

  /** The oracle: every order of a store in the order the API must return them. */
  const expectedOrder = async (storeId: string, where: object = {}) =>
    (await ctx.db.order.findMany({ where: { storeId, ...where }, select: { id: true, placedAt: true } }))
      .sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .map((o) => o.id);

  /** Follow nextCursor until it runs out. */
  const walk = async (agent: Agent, storeId: string, query: string): Promise<{ ids: string[]; pages: number }> => {
    const ids: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const sep = query.includes("?") ? "&" : "?";
      const { status, body } = await list(agent, storeId, cursor ? `${query}${sep}cursor=${cursor}` : query);
      expect(status).toBe(200);
      ids.push(...body.orders.map((o) => o.id));
      cursor = body.nextCursor;
      pages += 1;
      expect(pages).toBeLessThan(100); // never loop forever
    } while (cursor);
    return { ids, pages };
  };

  describe("shape", () => {
    it("returns newest first with exactly the documented fields (no internals)", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, [
        { number: "1001", placedAt: new Date("2026-06-01T10:00:00Z"), totalCents: 2500, billingName: "Ada Lovelace", billingEmail: "ada@example.test" },
        { number: "1002", placedAt: new Date("2026-06-02T10:00:00Z"), totalCents: 999, status: OrderStatus.SHIPPED },
      ]);
      const { status, body } = await list(await loginAgent(ctx.app, alice), storeA.id);
      expect(status).toBe(200);
      expect(body.orders.map((o) => o.number)).toEqual(["1002", "1001"]);
      expect(body.nextCursor).toBeNull();

      const older = body.orders[1]!;
      expect(Object.keys(older).sort()).toEqual(["currency", "customer", "id", "number", "placedAt", "status", "totalCents"]);
      expect(older).toMatchObject({
        number: "1001",
        status: "PROCESSING",
        placedAt: "2026-06-01T10:00:00.000Z",
        totalCents: 2500,
        currency: "USD",
        customer: { name: "Ada Lovelace", email: "ada@example.test" },
      });
    });

    it("allows missing customer details (admin or POS orders)", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, [{ billingName: "Walk-in", billingEmail: null }]);
      const { body } = await list(await loginAgent(ctx.app, alice), storeA.id);
      expect(body.orders[0]?.customer).toEqual({ name: "Walk-in", email: null });
    });

    it("returns an empty page for a store with no orders", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      const { status, body } = await list(await loginAgent(ctx.app, alice), storeA.id);
      expect(status).toBe(200);
      expect(body).toEqual({ orders: [], nextCursor: null });
    });
  });

  describe("keyset pagination", () => {
    it("visits EVERY order exactly once, in order, even when many share the same timestamp", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      // 13 distinct timestamps x 10 orders each: every page boundary lands in the middle of a tie.
      const specs = Array.from({ length: 130 }, (_, i) => ({ placedAt: new Date(Date.UTC(2026, 5, 1, 12, Math.floor(i / 10), 0)) }));
      await createOrders(ctx.db, storeA.id, specs);

      const agent = await loginAgent(ctx.app, alice);
      const { ids, pages } = await walk(agent, storeA.id, "?limit=25");
      const expected = await expectedOrder(storeA.id);
      expect(expected).toHaveLength(130);
      expect(ids).toEqual(expected); // same orders, same order
      expect(new Set(ids).size).toBe(130); // no duplicates
      expect(pages).toBe(6); // 25 x 5 + 5
    });

    it("gives no nextCursor when the last page is exactly full", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, Array.from({ length: 20 }, () => ({})));
      const { body } = await list(await loginAgent(ctx.app, alice), storeA.id, "?limit=20");
      expect(body.orders).toHaveLength(20);
      expect(body.nextCursor).toBeNull();
    });

    it("defaults to 50 per page and caps the page size", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, Array.from({ length: 60 }, () => ({})));
      const agent = await loginAgent(ctx.app, alice);
      expect((await list(agent, storeA.id)).body.orders).toHaveLength(50);
      expect((await list(agent, storeA.id, "?limit=200")).status).toBe(200);
      for (const bad of ["0", "201", "-1", "abc", "1.5", ""]) {
        const res = await list(agent, storeA.id, `?limit=${bad}`);
        expect(res.status, `limit=${bad}`).toBe(400);
      }
    });

    it("rejects a forged or damaged cursor with a 400", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      const agent = await loginAgent(ctx.app, alice);
      for (const bad of ["garbage", "AAAA", "e30", Buffer.from('{"t":1,"i":"x"}').toString("base64url")]) {
        const res = await list(agent, storeA.id, `?cursor=${bad}`);
        expect(res.status, bad).toBe(400);
      }
    });

    it("a cursor taken from one store cannot be used to read another: it only positions within the caller's own store", async () => {
      const { alice, carol, storeA, storeB } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, Array.from({ length: 10 }, () => ({})));
      await createOrders(ctx.db, storeB.id, Array.from({ length: 10 }, () => ({})), 5001);
      const aPage = await list(await loginAgent(ctx.app, alice), storeA.id, "?limit=3");
      expect(aPage.body.nextCursor).not.toBeNull();

      const bOrderIds = new Set((await ctx.db.order.findMany({ where: { storeId: storeB.id }, select: { id: true } })).map((o) => o.id));
      const viaB = await list(await loginAgent(ctx.app, carol), storeB.id, `?cursor=${aPage.body.nextCursor}`);
      expect(viaB.status).toBe(200);
      expect(viaB.body.orders.every((o) => bOrderIds.has(o.id))).toBe(true); // only Store B rows, never Store A's
    });
  });

  describe("filters", () => {
    it("filters by status: one, several (repeated or comma-separated), and rejects unknown statuses", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, [
        { number: "1", status: OrderStatus.SHIPPED },
        { number: "2", status: OrderStatus.PENDING },
        { number: "3", status: OrderStatus.SHIPPED },
        { number: "4", status: OrderStatus.CANCELLED },
      ]);
      const agent = await loginAgent(ctx.app, alice);
      const numbers = async (q: string) => (await list(agent, storeA.id, q)).body.orders.map((o) => o.number).sort();

      expect(await numbers("?status=SHIPPED")).toEqual(["1", "3"]);
      expect(await numbers("?status=SHIPPED&status=PENDING")).toEqual(["1", "2", "3"]);
      expect(await numbers("?status=SHIPPED,CANCELLED")).toEqual(["1", "3", "4"]);
      for (const bad of ["SHIPPING", "shipped", "SHIPPED,NOPE", "'; DROP TABLE orders; --"]) {
        expect((await list(agent, storeA.id, `?status=${encodeURIComponent(bad)}`)).status, bad).toBe(400);
      }
    });

    it("searches order number by PREFIX, and billing name or email by case-insensitive substring", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, [
        { number: "1001", billingName: "Grace Hopper", billingEmail: "grace@navy.test" },
        { number: "1002", billingName: "Alan Turing", billingEmail: "ALAN@BLETCHLEY.TEST" },
        { number: "2100", billingName: "Katherine Johnson", billingEmail: "kj@nasa.test" },
      ]);
      const agent = await loginAgent(ctx.app, alice);
      const numbers = async (q: string) => (await list(agent, storeA.id, `?q=${encodeURIComponent(q)}`)).body.orders.map((o) => o.number).sort();

      expect(await numbers("100")).toEqual(["1001", "1002"]); // prefix: "2100" contains 100 but does not start with it
      expect(await numbers("hopper")).toEqual(["1001"]); // case-insensitive name
      expect(await numbers("TURING")).toEqual(["1002"]);
      expect(await numbers("bletchley")).toEqual(["1002"]); // email, case-insensitive
      expect(await numbers("nasa.test")).toEqual(["2100"]);
      expect(await numbers("  hopper  ")).toEqual(["1001"]); // trimmed
      expect(await numbers("nobody-matches-this")).toEqual([]);
    });

    it("treats % _ and \\ in the search box as ordinary characters, never as LIKE wildcards", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, [
        { number: "1", billingName: "100% Cotton Co" },
        { number: "2", billingName: "snake_case Shop" },
        { number: "3", billingName: "back\\slash Ltd" },
        { number: "4", billingName: "Plain Name" },
        { number: "5", billingName: "Another Name" },
      ]);
      const agent = await loginAgent(ctx.app, alice);
      const numbers = async (q: string) => (await list(agent, storeA.id, `?q=${encodeURIComponent(q)}`)).body.orders.map((o) => o.number).sort();

      expect(await numbers("%")).toEqual(["1"]); // a real wildcard would match all five
      expect(await numbers("_")).toEqual(["2"]);
      expect(await numbers("\\")).toEqual(["3"]);
      expect(await numbers("a_e")).toEqual([]); // would match "Name" if _ were a wildcard
      expect(await numbers("%%")).toEqual([]);
    });

    it("ignores a blank search, and rejects an absurdly long one", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, [{}, {}]);
      const agent = await loginAgent(ctx.app, alice);
      expect((await list(agent, storeA.id, "?q=%20%20")).body.orders).toHaveLength(2);
      expect((await list(agent, storeA.id, `?q=${"x".repeat(101)}`)).status).toBe(400);
    });

    it("filters by date in the STORE's timezone, with an inclusive start and an exclusive end", async () => {
      const { alice } = await createWorld(ctx.db);
      const la = await createStore(ctx.db, alice.id, "LA Shop", { timezone: "America/Los_Angeles" });
      await createOrders(ctx.db, la.id, [
        { number: "before", placedAt: new Date("2026-11-01T06:59:59Z") }, // Oct 31, 23:59:59 PDT
        { number: "day-start", placedAt: new Date("2026-11-01T07:00:00Z") }, // Nov 1, 00:00:00 PDT (inclusive)
        { number: "late-night", placedAt: new Date("2026-11-02T07:30:00Z") }, // Nov 1, 23:30 PST: Nov 2 in UTC!
        { number: "day-end", placedAt: new Date("2026-11-02T07:59:59Z") }, // Nov 1, 23:59:59 PST
        { number: "next-day", placedAt: new Date("2026-11-02T08:00:00Z") }, // Nov 2, 00:00:00 PST (exclusive)
      ]);
      const agent = await loginAgent(ctx.app, alice);
      const numbers = async (q: string) => (await list(agent, la.id, q)).body.orders.map((o) => o.number).sort();

      expect(await numbers("?from=2026-11-01&to=2026-11-01")).toEqual(["day-end", "day-start", "late-night"]);
      expect(await numbers("?from=2026-11-02")).toEqual(["next-day"]);
      expect(await numbers("?to=2026-10-31")).toEqual(["before"]);
      expect(await numbers("?from=2026-11-01T07:00:00Z&to=2026-11-02T08:00:00Z")).toEqual(["day-end", "day-start", "late-night"]);
      expect(await numbers("?from=2026-11-01T07:00:00Z&to=2026-11-01T07:00:00Z")).toEqual([]); // exclusive end
    });

    it("rejects impossible or ambiguous dates with a 400", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      const agent = await loginAgent(ctx.app, alice);
      for (const bad of ["2026-02-30", "nonsense", "2026-11-01T10:00:00", "11/01/2026"]) {
        expect((await list(agent, storeA.id, `?from=${encodeURIComponent(bad)}`)).status, `from=${bad}`).toBe(400);
        expect((await list(agent, storeA.id, `?to=${encodeURIComponent(bad)}`)).status, `to=${bad}`).toBe(400);
      }
    });

    it("combines filters with AND, and pagination continues inside the filter", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      const specs = Array.from({ length: 60 }, (_, i) => ({
        status: i % 3 === 0 ? OrderStatus.SHIPPED : OrderStatus.PENDING,
        billingName: i % 2 === 0 ? "Even Customer" : "Odd Customer",
        placedAt: new Date(Date.UTC(2026, 5, 1, 0, i, 0)),
      }));
      await createOrders(ctx.db, storeA.id, specs);
      const agent = await loginAgent(ctx.app, alice);

      const { ids } = await walk(agent, storeA.id, "?status=SHIPPED&q=even&limit=4");
      const expected = await expectedOrder(storeA.id, { status: OrderStatus.SHIPPED, billingName: "Even Customer" });
      expect(expected.length).toBeGreaterThan(4); // sanity: more than one page
      expect(ids).toEqual(expected);
    });
  });

  describe("tenancy", () => {
    it("requires a session and store membership; a non-member sees the same 404 as a missing store", async () => {
      const { alice, carol, dave, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, [{}]);

      expect((await request(ctx.app).get(`/stores/${storeA.id}/orders`)).status).toBe(401);
      for (const outsider of [carol, dave]) {
        const res = await (await loginAgent(ctx.app, outsider)).get(`/stores/${storeA.id}/orders`);
        expect(res.status).toBe(404);
      }
      const missing = await (await loginAgent(ctx.app, alice)).get("/stores/00000000-0000-7000-8000-00000000dead/orders");
      const outsider = await (await loginAgent(ctx.app, carol)).get(`/stores/${storeA.id}/orders`);
      expect(outsider.body).toEqual(missing.body);
    });

    it("lets both OWNER and STAFF read orders", async () => {
      const { alice, bob, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, [{}]);
      for (const user of [alice, bob]) {
        expect((await list(await loginAgent(ctx.app, user), storeA.id)).body.orders).toHaveLength(1);
      }
    });

    it("never returns another store's orders, whatever the client sends", async () => {
      const { alice, storeA, storeB } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, [{ number: "A-1" }, { number: "A-2" }]);
      await createOrders(ctx.db, storeB.id, [{ number: "B-1" }]);
      const agent = await loginAgent(ctx.app, alice);

      expect((await list(agent, storeA.id)).body.orders.map((o) => o.number).sort()).toEqual(["A-1", "A-2"]);
      // A storeId smuggled into the query string, or a header, changes nothing.
      const smuggled = await agent.get(`/stores/${storeA.id}/orders?storeId=${storeB.id}`).set("X-Store-Id", storeB.id);
      expect((smuggled.body as ListBody).orders.map((o) => o.number).sort()).toEqual(["A-1", "A-2"]);
      // Searching for the other store's order number finds nothing.
      expect((await list(agent, storeA.id, "?q=B-1")).body.orders).toEqual([]);
    });

    it("a user who is STAFF in one store and OWNER in another only reads the store named in the URL", async () => {
      const { bob, storeA, storeB } = await createWorld(ctx.db);
      await addMember(ctx.db, storeB.id, bob.id, Role.OWNER);
      await createOrders(ctx.db, storeA.id, [{ number: "A-1" }]);
      await createOrders(ctx.db, storeB.id, [{ number: "B-1" }]);
      const asBob = await loginAgent(ctx.app, bob);
      expect((await list(asBob, storeA.id)).body.orders.map((o) => o.number)).toEqual(["A-1"]);
      expect((await list(asBob, storeB.id)).body.orders.map((o) => o.number)).toEqual(["B-1"]);
    });
  });
});

describe("orders: single order", () => {
  const ctx = useTestApp();

  const firstOrderId = async (storeId: string) => (await ctx.db.order.findFirstOrThrow({ where: { storeId } })).id;

  it("returns the order with its items and shipping details", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await createOrders(ctx.db, storeA.id, [{ number: "1001", totalCents: 3000, billingName: "Ada Lovelace" }]);
    const id = await firstOrderId(storeA.id);
    await addItems(ctx.db, storeA.id, id, [
      { sku: "TT-0001", name: "Tide Tee", quantity: 2, unitPriceCents: 1000 },
      { sku: "TT-0002", name: "Sticker", quantity: 1, unitPriceCents: 1000 },
    ]);
    const res = await (await loginAgent(ctx.app, alice)).get(`/stores/${storeA.id}/orders/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({
      id,
      number: "1001",
      status: "PROCESSING",
      currency: "USD",
      totalCents: 3000,
      customer: { name: "Ada Lovelace" },
    });
    expect(res.body.order.items.map((i: { sku: string; quantity: number; totalCents: number }) => [i.sku, i.quantity, i.totalCents])).toEqual([
      ["TT-0001", 2, 2000],
      ["TT-0002", 1, 1000],
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/storeId|store_id/);
  });

  it("is 404 for another store's order, IDENTICAL to an order that does not exist (compound-key lookup)", async () => {
    const { alice, storeA, storeB } = await createWorld(ctx.db);
    await createOrders(ctx.db, storeA.id, [{}]);
    await createOrders(ctx.db, storeB.id, [{}]);
    const bOrder = await firstOrderId(storeB.id);
    const agent = await loginAgent(ctx.app, alice);

    // Alice owns Store A. She asks Store A about an order id that belongs to Store B.
    const crossStore = await agent.get(`/stores/${storeA.id}/orders/${bOrder}`);
    const missing = await agent.get(`/stores/${storeA.id}/orders/${NO_SUCH_ORDER}`);
    expect(crossStore.status).toBe(404);
    expect(crossStore.body).toEqual(missing.body);
    // And asking Store B directly is refused as a non-member.
    expect((await agent.get(`/stores/${storeB.id}/orders/${bOrder}`)).status).toBe(404);
  });

  it("rejects a malformed order id with a 400 and requires a session", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    expect((await (await loginAgent(ctx.app, alice)).get(`/stores/${storeA.id}/orders/not-a-uuid`)).status).toBe(400);
    expect((await request(ctx.app).get(`/stores/${storeA.id}/orders/${NO_SUCH_ORDER}`)).status).toBe(401);
  });

  it("lets STAFF read an order too", async () => {
    const { bob, storeA } = await createWorld(ctx.db);
    await createOrders(ctx.db, storeA.id, [{}]);
    const res = await (await loginAgent(ctx.app, bob)).get(`/stores/${storeA.id}/orders/${await firstOrderId(storeA.id)}`);
    expect(res.status).toBe(200);
  });
});
