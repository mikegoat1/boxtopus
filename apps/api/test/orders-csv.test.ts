import { createServer, get as httpGet } from "node:http";
import type { AddressInfo } from "node:net";
import { OrderStatus } from "@boxtopus/db";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createOrders, createStore, createWorld } from "./helpers/factories.js";
import { parseCsv } from "./helpers/csv.js";
import { cookiePair, loginAgent, setCookieLine, type Agent } from "./helpers/session.js";
import { useTestApp } from "./helpers/app.js";

const HEADER = "number,placed_at,status,customer_name,customer_email,currency,subtotal,discount,shipping,tax,total,shipped_at";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("orders CSV export", () => {
  const ctx = useTestApp();

  /** Download as raw bytes, so the BOM and line endings can be checked exactly. */
  const download = async (agent: Agent, storeId: string, query = "") => {
    const res = await agent
      .get(`/stores/${storeId}/orders/export.csv${query}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on("data", (c: Buffer) => chunks.push(c));
        response.on("end", () => callback(null, Buffer.concat(chunks)));
      });
    const bytes = Buffer.isBuffer(res.body) ? res.body : Buffer.alloc(0);
    return { res, bytes, text: bytes.toString("utf8") };
  };

  describe("the file", () => {
    it("is a UTF-8 CSV download with a BOM (so Excel reads accents), CRLF lines, and a fixed header", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, [{ number: "1001" }]);
      const { res, bytes, text } = await download(await loginAgent(ctx.app, alice), storeA.id);

      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="orders-alpha-shop-\d{4}-\d{2}-\d{2}\.csv"$/);
      expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM
      expect(text.slice(1).split("\r\n")[0]).toBe(HEADER);
      expect(text.endsWith("\r\n")).toBe(true);
    });

    it("writes exact values: ISO UTC timestamps, status names, and money as exact decimals from integer cents", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, [
        { number: "1001", status: OrderStatus.SHIPPED, placedAt: new Date("2026-06-01T10:00:00Z"), totalCents: 2599, billingName: "Ada Lovelace", billingEmail: "ada@example.test" },
      ]);
      await ctx.db.order.updateMany({
        where: { storeId: storeA.id },
        data: { discountCents: 100, shippingCents: 599, taxCents: 173, shippedAt: new Date("2026-06-02T09:30:00Z") },
      });
      const { text } = await download(await loginAgent(ctx.app, alice), storeA.id);
      const [, row] = parseCsv(text);
      expect(row).toEqual([
        "1001", "2026-06-01T10:00:00.000Z", "SHIPPED", "Ada Lovelace", "ada@example.test", "USD",
        "25.99", "1.00", "5.99", "1.73", "25.99", "2026-06-02T09:30:00.000Z",
      ]);
    });

    it("formats each order's money by ITS currency (a yen has no decimals)", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, [{ number: "1", currency: "JPY", totalCents: 1500 }, { number: "2", currency: "USD", totalCents: 1500 }]);
      const rows = parseCsv((await download(await loginAgent(ctx.app, alice), storeA.id)).text).slice(1);
      const total = (n: string) => rows.find((r) => r[0] === n)?.[10];
      expect(total("1")).toBe("1500");
      expect(total("2")).toBe("15.00");
    });

    it("leaves blank cells for missing customer details and unshipped orders", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, [{ number: "1", billingName: null, billingEmail: null }]);
      const [, row] = parseCsv((await download(await loginAgent(ctx.app, alice), storeA.id)).text);
      expect([row?.[3], row?.[4], row?.[11]]).toEqual(["", "", ""]);
    });
  });

  describe("safety of what customers typed", () => {
    it("round-trips commas, quotes and line breaks exactly", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      const names = ['Smith, John', 'The "Boss" Ltd', "Line one\nLine two", "Mixed, \"all\"\r\nof it", "Müller Ünïcode ✓"];
      await createOrders(ctx.db, storeA.id, names.map((billingName, i) => ({ number: String(i + 1), billingName })));
      const rows = parseCsv((await download(await loginAgent(ctx.app, alice), storeA.id)).text).slice(1);
      expect(rows.map((r) => r[3]).sort()).toEqual([...names].sort());
    });

    it("neutralizes spreadsheet formulas in every customer-typed cell (CSV injection)", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      const evil = ['=HYPERLINK("http://evil.example","click")', "+1+1", "-2+3", "@SUM(A1:A9)", "\tcmd", "\rcmd"];
      await createOrders(ctx.db, storeA.id, evil.map((billingName, i) => ({ number: String(i + 1), billingName, billingEmail: `x${i}@example.test` })));
      // Also an order NUMBER and an EMAIL that start with a formula character.
      await createOrders(ctx.db, storeA.id, [{ number: "=1+1", billingName: "Plain", billingEmail: "=cmd@example.test" }], 99);

      const rows = parseCsv((await download(await loginAgent(ctx.app, alice), storeA.id)).text).slice(1);
      for (const row of rows) {
        for (const cell of [row[0], row[3], row[4]]) {
          expect(cell?.match(/^[=+\-@\t\r]/), `unguarded cell: ${JSON.stringify(cell)}`).toBeNull();
        }
      }
      // The guard only ADDS an apostrophe; the original text is still there.
      expect(rows.map((r) => r[3]).sort()).toEqual([...evil.map((e) => `'${e}`), "Plain"].sort());
    });
  });

  describe("size and streaming", () => {
    it("exports EVERY order exactly once across several internal pages, newest first", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, Array.from({ length: 2500 }, () => ({}))); // 3 internal pages of 1000
      const rows = parseCsv((await download(await loginAgent(ctx.app, alice), storeA.id)).text).slice(1);

      const oracle = (await ctx.db.order.findMany({ where: { storeId: storeA.id }, select: { id: true, number: true, placedAt: true } }))
        .sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime() || (a.id < b.id ? 1 : -1))
        .map((o) => o.number);
      expect(rows).toHaveLength(2500);
      expect(rows.map((r) => r[0])).toEqual(oracle);
      expect(new Set(rows.map((r) => r[0])).size).toBe(2500);
    });

    it("an empty store still returns just the header", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      const { res, text } = await download(await loginAgent(ctx.app, alice), storeA.id);
      expect(res.status).toBe(200);
      expect(parseCsv(text)).toEqual([HEADER.split(",")]);
    });
  });

  describe("filters match the list endpoint", () => {
    it("applies status, search, and store-timezone date filters", async () => {
      const { alice } = await createWorld(ctx.db);
      const la = await createStore(ctx.db, alice.id, "LA Shop", { timezone: "America/Los_Angeles" });
      await createOrders(ctx.db, la.id, [
        { number: "100", status: OrderStatus.SHIPPED, billingName: "Grace Hopper", placedAt: new Date("2026-11-02T07:30:00Z") }, // Nov 1 local
        { number: "101", status: OrderStatus.PENDING, billingName: "Grace Hopper", placedAt: new Date("2026-11-02T07:30:00Z") },
        { number: "200", status: OrderStatus.SHIPPED, billingName: "Alan Turing", placedAt: new Date("2026-11-02T07:30:00Z") },
        { number: "102", status: OrderStatus.SHIPPED, billingName: "Grace Hopper", placedAt: new Date("2026-11-02T08:00:00Z") }, // Nov 2 local
      ]);
      const agent = await loginAgent(ctx.app, alice);
      const numbers = async (q: string) => parseCsv((await download(agent, la.id, q)).text).slice(1).map((r) => r[0]).sort();

      expect(await numbers("?status=SHIPPED&q=grace&from=2026-11-01&to=2026-11-01")).toEqual(["100"]);
      expect(await numbers("?status=SHIPPED")).toEqual(["100", "102", "200"]);
      expect(await numbers("?q=10")).toEqual(["100", "101", "102"]);
      // And it is exactly what the list endpoint returns for the same filters.
      const listed = (await agent.get(`/stores/${la.id}/orders?status=SHIPPED&q=grace&from=2026-11-01&to=2026-11-01`)).body.orders;
      expect(listed.map((o: { number: string }) => o.number)).toEqual(["100"]);
    });

    it("rejects bad filters with a JSON 400 (not a half-written CSV)", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      const res = await (await loginAgent(ctx.app, alice)).get(`/stores/${storeA.id}/orders/export.csv?status=NOPE`);
      expect(res.status).toBe(400);
      expect(res.headers["content-type"]).toMatch(/application\/json/);
      expect(res.body.error.code).toBe("validation_error");
    });
  });

  describe("tenancy", () => {
    it("needs a session and membership, lets STAFF export, and only ever contains the caller's store", async () => {
      const { alice, bob, carol, dave, storeA, storeB } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, [{ number: "A-1" }, { number: "A-2" }]);
      await createOrders(ctx.db, storeB.id, [{ number: "B-1" }]);

      expect((await request(ctx.app).get(`/stores/${storeA.id}/orders/export.csv`)).status).toBe(401);
      expect((await (await loginAgent(ctx.app, carol)).get(`/stores/${storeA.id}/orders/export.csv`)).status).toBe(404);
      expect((await (await loginAgent(ctx.app, dave)).get(`/stores/${storeA.id}/orders/export.csv`)).status).toBe(404);

      for (const member of [alice, bob]) {
        const rows = parseCsv((await download(await loginAgent(ctx.app, member), storeA.id)).text).slice(1);
        expect(rows.map((r) => r[0]).sort()).toEqual(["A-1", "A-2"]);
      }
      // A storeId smuggled in the query changes nothing.
      const smuggled = await download(await loginAgent(ctx.app, alice), storeA.id, `?storeId=${storeB.id}`);
      expect(smuggled.text).not.toContain("B-1");
    });
  });

  describe("when the client goes away", () => {
    it("stops reading from the database instead of exporting into the void", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await createOrders(ctx.db, storeA.id, Array.from({ length: 5000 }, () => ({}))); // 5 internal pages

      // Make each page take ~60 ms, so a disconnect lands while pages are still being fetched.
      const original = ctx.db.order.findMany.bind(ctx.db.order);
      const spy = vi.spyOn(ctx.db.order, "findMany").mockImplementation((async (args: never) => {
        await sleep(60);
        return original(args);
      }) as never);

      const login = await request(ctx.app).post("/auth/login").send({ email: alice.email, password: alice.password });
      const cookie = cookiePair(setCookieLine(login, "bt_session") ?? "");

      const server = createServer(ctx.app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address() as AddressInfo;
      try {
        await new Promise<void>((resolve, reject) => {
          const req = httpGet({ host: "127.0.0.1", port, path: `/stores/${storeA.id}/orders/export.csv`, headers: { cookie } }, (res) => {
            res.once("data", () => {
              req.destroy(); // the user closes the tab after the first chunk
              resolve();
            });
          });
          req.on("error", () => undefined); // we caused it
          setTimeout(() => reject(new Error("no data arrived")), 5000).unref();
        });

        await sleep(500); // let any in-flight page finish
        const afterClose = spy.mock.calls.length;
        await sleep(500); // a leaking export would keep fetching pages during this window
        expect(spy.mock.calls.length).toBe(afterClose);
        expect(afterClose).toBeLessThan(5); // it did NOT read all five pages for a client that left
      } finally {
        spy.mockRestore();
        await new Promise((resolve) => server.close(resolve));
      }
      expect((await request(ctx.app).get("/health/live")).status).toBe(200); // the server is fine
    });
  });
});
