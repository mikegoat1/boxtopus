import { createHmac } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { decryptSecret } from "../src/modules/woo/crypto.js";
import { createWorld } from "./helpers/factories.js";
import { loginAgent } from "./helpers/session.js";
import { useTestApp } from "./helpers/app.js";
import { TEST_ORIGIN } from "./helpers/app.js";
import { TEST_SECRETS_KEY } from "./test-env.js";
import { wooOrder } from "./fixtures/woo-order.js";

const valid = { siteUrl: "https://shop.example.com", webhookSecret: "whsec-0123456789abcdef", consumerKey: "ck_abc", consumerSecret: "cs_def" };
const SECRET_FIELDS = ["whsec-0123456789abcdef", "ck_abc", "cs_def"];

describe("Woo connection settings: /stores/:storeId/woo", () => {
  const ctx = useTestApp({ wooAllowPrivateHosts: false });

  const put = (agent: Awaited<ReturnType<typeof loginAgent>>, storeId: string, body: unknown) => agent.put(`/stores/${storeId}/woo`).set("Origin", TEST_ORIGIN).send(body as object);

  it("lets the OWNER save the connection, encrypted, and never returns the secrets", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    const agent = await loginAgent(ctx.app, alice);
    const res = await put(agent, storeA.id, valid);
    expect(res.status).toBe(200);
    for (const secret of SECRET_FIELDS) expect(JSON.stringify(res.body)).not.toContain(secret);
    expect(res.body).toMatchObject({ siteUrl: "https://shop.example.com", webhook: { configured: true }, rest: { configured: true }, webhookPath: `/webhooks/woocommerce/${storeA.id}` });

    const row = await ctx.db.store.findUniqueOrThrow({ where: { id: storeA.id } });
    for (const stored of [row.wooWebhookSecretEnc, row.wooConsumerKeyEnc, row.wooConsumerSecretEnc]) {
      expect(stored).toMatch(/^v1:/);
      for (const secret of SECRET_FIELDS) expect(stored).not.toContain(secret);
    }
    expect(decryptSecret(row.wooWebhookSecretEnc!, TEST_SECRETS_KEY, `${storeA.id}:webhook`)).toBe(valid.webhookSecret);
    expect(decryptSecret(row.wooConsumerKeyEnc!, TEST_SECRETS_KEY, `${storeA.id}:consumer-key`)).toBe("ck_abc");
    expect(decryptSecret(row.wooConsumerSecretEnc!, TEST_SECRETS_KEY, `${storeA.id}:consumer-secret`)).toBe("cs_def");
    expect(row.externalUrl).toBe("https://shop.example.com");
  });

  it("allows partial updates and keeps what was not sent", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    const agent = await loginAgent(ctx.app, alice);
    await put(agent, storeA.id, valid);
    const res = await put(agent, storeA.id, { webhookSecret: "a-brand-new-webhook-secret" });
    expect(res.status).toBe(200);
    const row = await ctx.db.store.findUniqueOrThrow({ where: { id: storeA.id } });
    expect(decryptSecret(row.wooWebhookSecretEnc!, TEST_SECRETS_KEY, `${storeA.id}:webhook`)).toBe("a-brand-new-webhook-secret");
    expect(decryptSecret(row.wooConsumerKeyEnc!, TEST_SECRETS_KEY, `${storeA.id}:consumer-key`)).toBe("ck_abc"); // untouched
  });

  it("normalizes the site URL: keeps a subdirectory, drops the trailing slash, query, and fragment", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    const agent = await loginAgent(ctx.app, alice);
    const res = await put(agent, storeA.id, { siteUrl: "https://Shop.Example.com/store/?utm=1#top" });
    expect(res.status).toBe(200);
    expect(res.body.siteUrl).toBe("https://shop.example.com/store");
  });

  it("rejects bad input with 400 and saves nothing", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    const agent = await loginAgent(ctx.app, alice);
    const bad: unknown[] = [
      {}, // nothing to change
      { siteUrl: "not a url" },
      { siteUrl: "ftp://shop.example.com" },
      { siteUrl: "http://shop.example.com" }, // plain http: Woo REST credentials would travel in the clear
      { siteUrl: "https://user:pass@shop.example.com" },
      { webhookSecret: "" },
      { consumerKey: "x".repeat(501) },
      { surprise: "field" },
    ];
    for (const body of bad) expect((await put(agent, storeA.id, body)).status, JSON.stringify(body)).toBe(400);
    const row = await ctx.db.store.findUniqueOrThrow({ where: { id: storeA.id } });
    expect(row.wooWebhookSecretEnc).toBeNull();
    expect(row.externalUrl).toBeNull();
  });

  it("refuses loopback, private, and internal hosts (SSRF), because the server will call this URL", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    const agent = await loginAgent(ctx.app, alice);
    for (const siteUrl of ["https://localhost", "https://127.0.0.1", "https://10.0.0.5", "https://169.254.169.254", "https://192.168.0.10", "https://[::1]", "https://intranet.local", "https://db.internal"]) {
      expect((await put(agent, storeA.id, { siteUrl })).status, siteUrl).toBe(400);
    }
  });

  it("is OWNER only to change; STAFF can read status; non-members get 404; anonymous gets 401", async () => {
    const { alice, bob, carol, dave, storeA } = await createWorld(ctx.db);
    expect((await put(await loginAgent(ctx.app, bob), storeA.id, valid)).status).toBe(403);
    expect((await put(await loginAgent(ctx.app, dave), storeA.id, valid)).status).toBe(404);
    expect((await put(await loginAgent(ctx.app, carol), storeA.id, valid)).status).toBe(404); // owner of ANOTHER store
    expect((await request(ctx.app).put(`/stores/${storeA.id}/woo`).set("Origin", TEST_ORIGIN).send(valid)).status).toBe(401);

    await put(await loginAgent(ctx.app, alice), storeA.id, valid);
    const staff = await (await loginAgent(ctx.app, bob)).get(`/stores/${storeA.id}/woo`);
    expect(staff.status).toBe(200);
    expect(staff.body.webhook.configured).toBe(true);
    for (const secret of SECRET_FIELDS) expect(JSON.stringify(staff.body)).not.toContain(secret);
    expect((await (await loginAgent(ctx.app, dave)).get(`/stores/${storeA.id}/woo`)).status).toBe(404);
    expect(await ctx.db.store.count({ where: { wooConsumerKeyEnc: { not: null } } })).toBe(1); // only store A, written by alice
  });

  it("blocks cross-site browser writes (the global Origin check applies)", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    const agent = await loginAgent(ctx.app, alice);
    const res = await agent.put(`/stores/${storeA.id}/woo`).set("Origin", "https://evil.example").send(valid);
    expect(res.status).toBe(403);
  });

  it("reports status: when the last webhook arrived, failed events, and the last sync", async () => {
    const { alice, storeA, storeB } = await createWorld(ctx.db);
    const agent = await loginAgent(ctx.app, alice);
    expect((await agent.get(`/stores/${storeA.id}/woo`)).body).toMatchObject({ webhook: { configured: false, lastReceivedAt: null }, rest: { configured: false }, lastSyncedAt: null, failedEvents: 0 });

    const received = new Date("2026-12-14T12:00:00.000Z");
    await ctx.db.webhookEvent.create({ data: { source: "WOOCOMMERCE", externalId: "a:1", storeId: storeA.id, topic: "order.updated", payload: {}, status: "FAILED", receivedAt: received } });
    await ctx.db.webhookEvent.create({ data: { source: "WOOCOMMERCE", externalId: "b:1", storeId: storeB.id, topic: "order.updated", payload: {}, status: "FAILED", receivedAt: new Date() } }); // another store's
    await ctx.db.store.update({ where: { id: storeA.id }, data: { lastSyncedAt: new Date("2026-12-14T11:00:00.000Z") } });
    expect((await agent.get(`/stores/${storeA.id}/woo`)).body).toMatchObject({ webhook: { lastReceivedAt: "2026-12-14T12:00:00.000Z" }, lastSyncedAt: "2026-12-14T11:00:00.000Z", failedEvents: 1 });
  });

  it("connects the dots: after the owner saves a webhook secret, a delivery signed with it is accepted and applied", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await put(await loginAgent(ctx.app, alice), storeA.id, valid);
    const body = JSON.stringify(wooOrder());
    const signature = createHmac("sha256", valid.webhookSecret).update(body).digest("base64");
    const res = await request(ctx.app).post(`/webhooks/woocommerce/${storeA.id}`).set("Content-Type", "application/json").set("X-WC-Webhook-Topic", "order.created").set("X-WC-Webhook-Signature", signature).send(body);
    expect(res.status).toBe(200);
    expect(await ctx.db.order.count({ where: { storeId: storeA.id } })).toBe(1);
  });

  it("counts only real webhooks as 'last received': events pulled by a sync must not hide a dead webhook", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    const agent = await loginAgent(ctx.app, alice);
    const make = (externalId: string, topic: string, receivedAt: Date) =>
      ctx.db.webhookEvent.create({ data: { source: "WOOCOMMERCE", externalId, storeId: storeA.id, topic, payload: {}, status: "PROCESSED", receivedAt } });

    await make("a:synced", "order.synced", new Date("2026-12-14T12:00:00.000Z")); // a reconcile, newest
    expect((await agent.get(`/stores/${storeA.id}/woo`)).body.webhook.lastReceivedAt).toBeNull();

    await make("a:hook", "order.updated", new Date("2026-12-10T08:00:00.000Z")); // an actual webhook, older
    expect((await agent.get(`/stores/${storeA.id}/woo`)).body.webhook.lastReceivedAt).toBe("2026-12-10T08:00:00.000Z");
  });
});
