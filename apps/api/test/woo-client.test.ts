import { afterEach, describe, expect, it } from "vitest";
import { assertPublicHost, createWooClient, WooApiError } from "../src/modules/woo/client.js";
import { startFakeWoo } from "./helpers/fake-woo.js";
import { wooOrder } from "./fixtures/woo-order.js";

type Fake = Awaited<ReturnType<typeof startFakeWoo>>;
const open: Fake[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((f) => f.close()));
});
async function fake(options?: Parameters<typeof startFakeWoo>[0]) {
  const f = await startFakeWoo(options);
  open.push(f);
  return f;
}
const client = (baseUrl: string, extra = {}) => createWooClient({ baseUrl, consumerKey: "ck_test", consumerSecret: "cs_super_secret", allowPrivateHosts: true, ...extra });

describe("WooCommerce REST client", () => {
  it("requests orders the way Woo expects: basic auth, GMT dates, oldest-modified first, paged", async () => {
    const woo = await fake({ orders: [wooOrder({ id: 1 }) as never] });
    const since = new Date("2026-12-14T09:00:00.000Z");
    const page = await client(woo.url).listOrders({ modifiedAfter: since, page: 2, perPage: 100 });

    expect(page.totalPages).toBe(1);
    const req = woo.requests[0]!;
    expect(req.path).toBe("/wp-json/wc/v3/orders");
    expect(req.authorization).toBe(`Basic ${Buffer.from("ck_test:cs_super_secret").toString("base64")}`);
    expect(Object.fromEntries(req.query)).toMatchObject({
      per_page: "100",
      page: "2",
      orderby: "modified",
      order: "asc",
      dates_are_gmt: "true",
      modified_after: "2026-12-14T09:00:00.000Z",
      status: "any",
    });
  });

  it("returns the orders and the page count, and works when Woo lives in a subdirectory", async () => {
    const orders = Array.from({ length: 5 }, (_, i) => wooOrder({ id: i + 1, number: String(i + 1) }) as never);
    const woo = await fake({ orders });
    const first = await client(`${woo.url}/shop/`).listOrders({ page: 1, perPage: 2 });
    expect(first.orders).toHaveLength(2);
    expect(first.totalPages).toBe(3);
    expect(woo.requests[0]?.path).toBe("/shop/wp-json/wc/v3/orders");
    expect(woo.requests[0]?.query.has("modified_after")).toBe(false);
  });

  it("turns an HTTP error into a WooApiError that never contains the credentials", async () => {
    const woo = await fake({ respond: (_req, res) => void res.writeHead(401, { "Content-Type": "application/json" }).end('{"code":"woocommerce_rest_cannot_view","message":"Sorry"}') ?? true });
    const error = await client(woo.url).listOrders({ page: 1, perPage: 10 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WooApiError);
    expect((error as WooApiError).status).toBe(401);
    expect(String(error)).not.toContain("cs_super_secret");
    expect(String(error)).not.toContain("ck_test");
  });

  it("rejects a body that is not a JSON array", async () => {
    const html = await fake({ respond: (_req, res) => void res.writeHead(200, { "Content-Type": "text/html" }).end("<html>maintenance</html>") ?? true });
    await expect(client(html.url).listOrders({ page: 1, perPage: 10 })).rejects.toThrow(/not valid json|unexpected/i);
    const obj = await fake({ respond: (_req, res) => void res.writeHead(200, { "Content-Type": "application/json" }).end('{"orders":[]}') ?? true });
    await expect(client(obj.url).listOrders({ page: 1, perPage: 10 })).rejects.toThrow(/array/i);
  });

  it("does not follow redirects (a shop must not be able to bounce us to an internal address)", async () => {
    const target = await fake();
    const woo = await fake({ respond: (_req, res) => void res.writeHead(302, { Location: `${target.url}/wp-json/wc/v3/orders` }).end() ?? true });
    await expect(client(woo.url).listOrders({ page: 1, perPage: 10 })).rejects.toThrow(/redirect/i);
    expect(target.requests).toHaveLength(0);
  });

  it("gives up on a slow server", async () => {
    const woo = await fake({ respond: () => true }); // never answers
    await expect(client(woo.url, { timeoutMs: 150 }).listOrders({ page: 1, perPage: 10 })).rejects.toThrow(/timed out/i);
  });

  it("refuses an oversized response", async () => {
    const woo = await fake({ respond: (_req, res) => void res.writeHead(200, { "Content-Type": "application/json", "Content-Length": String(50 * 1024 * 1024) }).end("[") ?? true });
    await expect(client(woo.url).listOrders({ page: 1, perPage: 10 })).rejects.toThrow(/too large/i);
  });

  it("will not connect to a private address when private hosts are not allowed (SSRF guard)", async () => {
    const woo = await fake();
    await expect(client(woo.url, { allowPrivateHosts: false }).listOrders({ page: 1, perPage: 10 })).rejects.toThrow(/not allowed|private/i);
    expect(woo.requests).toHaveLength(0);
  });
});

describe("assertPublicHost (SSRF guard)", () => {
  const lookupTo = (...addresses: string[]) => async () => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

  it("accepts a host that resolves only to public addresses", async () => {
    await expect(assertPublicHost("shop.example.com", lookupTo("93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"))).resolves.toBeUndefined();
  });

  it("rejects loopback, private, link-local, cloud-metadata, CGNAT, and unspecified addresses", async () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "172.16.0.9", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fc00::1", "fd12:3456::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1"]) {
      await expect(assertPublicHost("shop.example.com", lookupTo(address)), address).rejects.toThrow(/not allowed/i);
    }
  });

  it("rejects when ANY resolved address is private (a mixed answer is still an attack)", async () => {
    await expect(assertPublicHost("shop.example.com", lookupTo("93.184.216.34", "10.0.0.5"))).rejects.toThrow(/not allowed/i);
  });

  it("checks IP literals and obvious internal names without needing DNS", async () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]", "169.254.169.254", "intranet.local", "db.internal", "10.0.0.1"]) {
      await expect(assertPublicHost(host, lookupTo("93.184.216.34")), host).rejects.toThrow(/not allowed/i);
    }
  });

  it("rejects a host that does not resolve", async () => {
    await expect(assertPublicHost("nope.example.com", async () => [])).rejects.toThrow(/resolve/i);
  });
});
