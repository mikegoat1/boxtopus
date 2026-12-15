import { createHmac } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { encryptSecret } from "../src/modules/woo/crypto.js";
import { createStore, createUser } from "./helpers/factories.js";
import { useTestApp } from "./helpers/app.js";
import { TEST_SECRETS_KEY } from "./test-env.js";
import { wooOrder } from "./fixtures/woo-order.js";

const sign = (body: string, secret: string) => createHmac("sha256", secret).update(body).digest("base64");

describe("POST /webhooks/woocommerce/:storeId", () => {
  const logs: string[] = [];
  const ctx = useTestApp({ logs, limits: { webhooks: { windowMs: 60_000, limit: 1_000 } } });

  async function storeWithSecret(secret = "store-a-webhook-secret") {
    const owner = await createUser(ctx.db, { email: `owner-${Math.random().toString(36).slice(2)}@example.test`, name: "Owner" });
    const store = await createStore(ctx.db, owner.id, "Store");
    await ctx.db.store.update({ where: { id: store.id }, data: { wooWebhookSecretEnc: encryptSecret(secret, TEST_SECRETS_KEY, `${store.id}:webhook`) } });
    return { ...store, secret };
  }

  /** Send like WooCommerce does: raw JSON body, its signature, and the topic header. */
  function deliver(storeId: string, body: string, opts: { secret?: string; signature?: string | null; topic?: string } = {}) {
    const req = request(ctx.app)
      .post(`/webhooks/woocommerce/${storeId}`)
      .set("Content-Type", "application/json")
      .set("X-WC-Webhook-Topic", opts.topic ?? "order.updated")
      .set("X-WC-Webhook-Source", "https://shop.example.test/");
    if (opts.signature !== null) req.set("X-WC-Webhook-Signature", opts.signature ?? sign(body, opts.secret ?? "store-a-webhook-secret"));
    return req.send(body);
  }
  const rows = () => ctx.db.webhookEvent.findMany();

  it("accepts a correctly signed delivery and records it for processing", async () => {
    const store = await storeWithSecret();
    const body = JSON.stringify(wooOrder());
    const res = await deliver(store.id, body);
    expect(res.status).toBe(200);
    const [row, ...others] = await rows();
    expect(others).toHaveLength(0);
    expect(row).toMatchObject({ source: "WOOCOMMERCE", storeId: store.id, topic: "order.updated", status: "RECEIVED" });
    expect(row?.externalId).toMatch(new RegExp(`^${store.id}:[0-9a-f]{64}$`));
    expect(row?.payload).toMatchObject({ id: 727, status: "processing" });
  });

  it("is idempotent: the same delivery twice is stored once, a different body is a different event", async () => {
    const store = await storeWithSecret();
    const body = JSON.stringify(wooOrder());
    expect((await deliver(store.id, body)).status).toBe(200);
    expect((await deliver(store.id, body)).status).toBe(200); // Woo must still see success
    expect(await rows()).toHaveLength(1);
    await deliver(store.id, JSON.stringify(wooOrder({ status: "completed" })));
    expect(await rows()).toHaveLength(2);
  });

  it("returns 401 and stores nothing for a bad, missing, or another store's signature", async () => {
    const a = await storeWithSecret("secret-a");
    const body = JSON.stringify(wooOrder());
    expect((await deliver(a.id, body, { signature: sign(body, "wrong") })).status).toBe(401);
    expect((await deliver(a.id, body, { signature: null })).status).toBe(401);
    expect((await deliver(a.id, body, { signature: "" })).status).toBe(401);
    expect((await deliver(a.id, JSON.stringify(wooOrder({ total: "1.00" })), { signature: sign(body, "secret-a") })).status).toBe(401); // tampered body

    const b = await storeWithSecret("secret-b");
    expect((await deliver(b.id, body, { signature: sign(body, "secret-a") })).status).toBe(401); // signed with store A's secret, sent to store B
    expect(await rows()).toHaveLength(0);
  });

  it("answers WooCommerce's creation ping (unsigned, non-JSON) with 200 and stores nothing", async () => {
    const store = await storeWithSecret();
    const res = await request(ctx.app).post(`/webhooks/woocommerce/${store.id}`).type("form").send("webhook_id=12");
    expect(res.status).toBe(200);
    expect(await rows()).toHaveLength(0);
    // ...but an unsigned body that is not the ping is rejected
    expect((await request(ctx.app).post(`/webhooks/woocommerce/${store.id}`).type("form").send("anything=else")).status).toBe(401);
  });

  it("returns 404 for an unknown store, a malformed id, or a store with no webhook secret configured", async () => {
    const body = JSON.stringify(wooOrder());
    expect((await deliver("019b76da-a806-7786-b010-a58e36c3142e", body)).status).toBe(404);
    expect((await deliver("not-a-uuid", body)).status).toBe(404);
    const owner = await createUser(ctx.db, { email: "o@example.test", name: "O" });
    const bare = await createStore(ctx.db, owner.id, "No secret yet");
    expect((await deliver(bare.id, body)).status).toBe(404);
  });

  it("acknowledges (200) but ignores topics we do not handle, because the topic header is not signed", async () => {
    const store = await storeWithSecret();
    const body = JSON.stringify(wooOrder());
    for (const topic of ["product.updated", "coupon.created", "something.weird", ""]) {
      const res = await deliver(store.id, body, { topic });
      expect(res.status, topic).toBe(200);
    }
    expect(await rows()).toHaveLength(0);
    for (const topic of ["order.created", "order.updated", "order.deleted"]) await deliver(store.id, JSON.stringify({ ...wooOrder(), n: topic }), { topic });
    expect(await rows()).toHaveLength(3);
  });

  it("rejects a correctly signed body that is not JSON with 400", async () => {
    const store = await storeWithSecret();
    const body = "this is not json";
    expect((await deliver(store.id, body)).status).toBe(400);
    expect(await rows()).toHaveLength(0);
  });

  it("rejects an oversized body", async () => {
    const store = await storeWithSecret();
    const body = JSON.stringify({ blob: "x".repeat(2 * 1024 * 1024) });
    expect((await deliver(store.id, body)).status).toBe(413);
    expect(await rows()).toHaveLength(0);
  });

  it("does not need a browser Origin: a foreign Origin header does not block a validly signed delivery", async () => {
    const store = await storeWithSecret();
    const body = JSON.stringify(wooOrder());
    const res = await request(ctx.app)
      .post(`/webhooks/woocommerce/${store.id}`)
      .set("Content-Type", "application/json")
      .set("X-WC-Webhook-Topic", "order.updated")
      .set("X-WC-Webhook-Signature", sign(body, "store-a-webhook-secret"))
      .set("Origin", "https://woo-host.example")
      .send(body);
    expect(res.status).toBe(200);
  });

  it("never logs the signature or the secret", async () => {
    const store = await storeWithSecret("logs-must-not-contain-this");
    const body = JSON.stringify(wooOrder());
    const signature = sign(body, "logs-must-not-contain-this");
    logs.length = 0;
    await deliver(store.id, body, { signature });
    await deliver(store.id, body, { signature: "bad-signature-value-123" });
    const all = logs.join("\n");
    expect(all).not.toContain(signature);
    expect(all).not.toContain("bad-signature-value-123");
    expect(all).not.toContain("logs-must-not-contain-this");
    expect(all).toContain("/webhooks/woocommerce/"); // but the request itself is logged
  });
});

describe("webhook rate limit", () => {
  const ctx = useTestApp({ limits: { webhooks: { windowMs: 60_000, limit: 3 } } });

  it("limits per store, so one noisy store cannot starve another", async () => {
    const owner = await createUser(ctx.db, { email: "o@example.test", name: "O" });
    const a = await createStore(ctx.db, owner.id, "A");
    const b = await createStore(ctx.db, owner.id, "B");
    const ping = (id: string) => request(ctx.app).post(`/webhooks/woocommerce/${id}`).type("form").send("webhook_id=1");
    for (let i = 0; i < 3; i++) await ping(a.id);
    expect((await ping(a.id)).status).toBe(429);
    expect((await ping(b.id)).status).not.toBe(429);
  });
});
