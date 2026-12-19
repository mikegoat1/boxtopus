import { createHmac } from "node:crypto";
import { createPrismaClient } from "@boxtopus/db";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { dispatchNotifications } from "../src/modules/notifications/dispatch.js";
import { ResendNotifier } from "../src/modules/notifications/notifier.js";
import { shippedEmail } from "../src/modules/notifications/templates.js";
import { encryptSecret } from "../src/modules/woo/crypto.js";
import { processEvent } from "../src/modules/woo/process.js";
import { useTestApp } from "./helpers/app.js";
import { createWorld } from "./helpers/factories.js";
import { FakeNotifier } from "./helpers/fake-notifier.js";
import { TEST_SECRETS_KEY, testDatabaseUrl } from "./test-env.js";
import { wooOrder } from "./fixtures/woo-order.js";

/** Woo GMT timestamps ("2026-12-14T10:00:00"), relative to the real clock so the "recent" guard behaves. */
const gmt = (msAgo: number) => new Date(Date.now() - msAgo).toISOString().slice(0, 19);
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

describe("shipped notifier: enqueued with the order change, sent by a dispatcher", () => {
  const ctx = useTestApp();
  let n = 0;

  async function apply(storeId: string, payload: unknown, topic = "order.updated") {
    const row = await ctx.db.webhookEvent.create({
      data: { source: "WOOCOMMERCE", externalId: `${storeId}:notif-${++n}`, storeId, topic, payload: payload as never },
    });
    const outcome = await processEvent(ctx.db, row.id);
    return { id: row.id, outcome };
  }
  const subscribe = (userId: string, stripeStatus = "active") =>
    ctx.db.subscription.create({ data: { userId, stripeSubscriptionId: `sub_${userId}`, stripeStatus } });
  const notifications = () => ctx.db.notification.findMany({ orderBy: { createdAt: "asc" } });
  const theOrder = () => ctx.db.order.findFirstOrThrow();

  /** An order seen as processing, then shipped a moment ago: the one real transition. */
  async function shipOrder(storeId: string, overrides: Record<string, unknown> = {}) {
    await apply(storeId, wooOrder({ date_modified_gmt: gmt(20 * MIN), ...overrides }));
    await apply(storeId, wooOrder({ status: "shipped", date_modified_gmt: gmt(1 * MIN), ...overrides }));
  }

  it("sends exactly one email when an order moves to SHIPPED, then records it", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await subscribe(alice.id);
    await shipOrder(storeA.id);

    expect(await notifications()).toMatchObject([{ kind: "ORDER_SHIPPED", status: "PENDING", storeId: storeA.id }]);

    const notifier = new FakeNotifier();
    expect(await dispatchNotifications(ctx.db, notifier)).toMatchObject({ sent: 1, skipped: 0, failed: 0 });

    const order = await theOrder();
    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0]).toMatchObject({ to: "ada.lovelace@example.test", idempotencyKey: `shipped/${order.id}` });
    expect(notifier.sent[0]?.subject).toContain("727");
    expect(notifier.sent[0]?.html).toContain("Alpha Shop");
    expect(await notifications()).toMatchObject([{ status: "SENT" }]);
    expect((await notifications())[0]?.sentAt).not.toBeNull();
    expect(order.shippingNotifiedAt).not.toBeNull();
    expect(order.shippedAt).not.toBeNull();
  });

  it("sends nothing the second time the dispatcher runs", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await subscribe(alice.id);
    await shipOrder(storeA.id);
    const notifier = new FakeNotifier();
    await dispatchNotifications(ctx.db, notifier);
    expect(await dispatchNotifications(ctx.db, notifier)).toMatchObject({ sent: 0 });
    expect(notifier.sent).toHaveLength(1);
  });

  it("does not enqueue again for a replayed event or another SHIPPED update of the same order", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await subscribe(alice.id);
    await apply(storeA.id, wooOrder({ date_modified_gmt: gmt(20 * MIN) }));
    const first = await apply(storeA.id, wooOrder({ status: "shipped", date_modified_gmt: gmt(5 * MIN) }));
    expect(await processEvent(ctx.db, first.id)).toMatchObject({ outcome: "already" }); // replay
    await apply(storeA.id, wooOrder({ status: "shipped", date_modified_gmt: gmt(1 * MIN), total: "103.25" })); // still shipped
    expect(await notifications()).toHaveLength(1);
  });

  it("sends only once even if the order is shipped, reverted, and shipped again", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await subscribe(alice.id);
    await shipOrder(storeA.id);
    await apply(storeA.id, wooOrder({ status: "processing", date_modified_gmt: gmt(0.5 * MIN) }));
    await apply(storeA.id, wooOrder({ status: "shipped", date_modified_gmt: gmt(0.1 * MIN) }));
    expect(await notifications()).toHaveLength(1);
  });

  it("never emails customers for orders that were already shipped when first seen (backfill)", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await subscribe(alice.id);
    await apply(storeA.id, wooOrder({ status: "shipped", date_modified_gmt: gmt(2 * MIN) }), "order.synced");
    const notifier = new FakeNotifier();
    await dispatchNotifications(ctx.db, notifier);
    expect(notifier.sent).toHaveLength(0);
    expect((await notifications()).every((row) => row.status === "SKIPPED")).toBe(true);
  });

  it("skips a shipment that is older than a week, so catching up after an outage does not email stale news", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await subscribe(alice.id);
    await apply(storeA.id, wooOrder({ date_modified_gmt: gmt(30 * DAY) }));
    await apply(storeA.id, wooOrder({ status: "shipped", date_modified_gmt: gmt(10 * DAY) }));
    const notifier = new FakeNotifier();
    await dispatchNotifications(ctx.db, notifier);
    expect(notifier.sent).toHaveLength(0);
    expect(await notifications()).toMatchObject([{ status: "SKIPPED", skipReason: "too_old" }]);
  });

  it("is a paid feature: no subscription means skipped, and subscribing later does not replay old shipments", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await shipOrder(storeA.id);
    expect(await notifications()).toMatchObject([{ status: "SKIPPED", skipReason: "no_subscription" }]);

    await subscribe(alice.id);
    const notifier = new FakeNotifier();
    await dispatchNotifications(ctx.db, notifier);
    expect(notifier.sent).toHaveLength(0);
  });

  it("follows the subscription rules: past_due still sends, canceled does not", async () => {
    const { alice, carol, storeA, storeB } = await createWorld(ctx.db);
    await subscribe(alice.id, "past_due");
    await subscribe(carol.id, "canceled");
    await shipOrder(storeA.id);
    await shipOrder(storeB.id);
    const notifier = new FakeNotifier();
    await dispatchNotifications(ctx.db, notifier);
    expect(notifier.sent).toHaveLength(1);
    const byStore = Object.fromEntries((await notifications()).map((row) => [row.storeId, row]));
    expect(byStore[storeA.id]).toMatchObject({ status: "SENT" });
    expect(byStore[storeB.id]).toMatchObject({ status: "SKIPPED", skipReason: "no_subscription" });
  });

  it("re-checks the subscription at send time: an owner who cancels in between is not billed-for-free", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await subscribe(alice.id);
    await shipOrder(storeA.id);
    await ctx.db.subscription.update({ where: { userId: alice.id }, data: { stripeStatus: "canceled" } });
    const notifier = new FakeNotifier();
    await dispatchNotifications(ctx.db, notifier);
    expect(notifier.sent).toHaveLength(0);
    expect(await notifications()).toMatchObject([{ status: "SKIPPED", skipReason: "no_subscription" }]);
  });

  it("skips an order with no billing email", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await subscribe(alice.id);
    const noEmail = { billing: { first_name: "Ada", last_name: "Lovelace", email: "" } };
    await shipOrder(storeA.id, noEmail);
    const notifier = new FakeNotifier();
    await dispatchNotifications(ctx.db, notifier);
    expect(notifier.sent).toHaveLength(0);
    expect(await notifications()).toMatchObject([{ status: "SKIPPED", skipReason: "no_recipient" }]);
  });

  it("skips if the order is no longer SHIPPED by the time the dispatcher runs", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await subscribe(alice.id);
    await shipOrder(storeA.id);
    await apply(storeA.id, wooOrder({ status: "cancelled", date_modified_gmt: gmt(0.5 * MIN) }));
    const notifier = new FakeNotifier();
    await dispatchNotifications(ctx.db, notifier);
    expect(notifier.sent).toHaveLength(0);
    expect(await notifications()).toMatchObject([{ status: "SKIPPED", skipReason: "no_longer_shipped" }]);
  });

  describe("when the provider fails", () => {
    it("keeps the row for a retry, stores a safe error, and sends once it recovers", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await subscribe(alice.id);
      await shipOrder(storeA.id);
      const notifier = new FakeNotifier();
      notifier.failNext(1);

      expect(await dispatchNotifications(ctx.db, notifier)).toMatchObject({ sent: 0, failed: 1 });
      const [row] = await notifications();
      expect(row).toMatchObject({ status: "PENDING", attempts: 1 });
      expect(row?.lastError).toBeTruthy();
      expect(row?.lastError).not.toContain("example.test"); // never the recipient address
      expect((await theOrder()).shippingNotifiedAt).toBeNull();

      expect(await dispatchNotifications(ctx.db, notifier)).toMatchObject({ sent: 1, failed: 0 });
      expect(notifier.sent).toHaveLength(1);
      expect(await notifications()).toMatchObject([{ status: "SENT", attempts: 2 }]);
    });

    it("gives up after the attempt limit instead of retrying forever", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await subscribe(alice.id);
      await shipOrder(storeA.id);
      const notifier = new FakeNotifier();
      notifier.failNext(99);
      for (let i = 0; i < 3; i++) await dispatchNotifications(ctx.db, notifier, { maxAttempts: 3 });
      expect(await notifications()).toMatchObject([{ status: "SKIPPED", skipReason: "send_failed", attempts: 3 }]);
      expect(await dispatchNotifications(ctx.db, notifier, { maxAttempts: 3 })).toMatchObject({ sent: 0, failed: 0 });
    });
  });

  describe("two dispatchers at once", () => {
    it("send once between them", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await subscribe(alice.id);
      await shipOrder(storeA.id);
      const notifier = new FakeNotifier();
      let release: () => void = () => undefined;
      notifier.gate = new Promise<void>((resolve) => (release = resolve));

      const first = dispatchNotifications(ctx.db, notifier);
      await new Promise((r) => setTimeout(r, 150)); // let the first one claim the row and block inside send()
      const second = await dispatchNotifications(ctx.db, notifier); // finds nothing claimable
      release();
      const firstResult = await first;

      expect(second).toMatchObject({ sent: 0 });
      expect(firstResult).toMatchObject({ sent: 1 });
      expect(notifier.sent).toHaveLength(1);
    });

    it("preserves lease timestamps even when PostgreSQL defaults to Pacific time", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await subscribe(alice.id);
      await shipOrder(storeA.id);
      const [row] = await notifications();
      const url = new URL(testDatabaseUrl());
      url.searchParams.set("options", "-c timezone=America/Los_Angeles");
      const db = createPrismaClient(url.toString(), { max: 1 });
      try {
        // Exercise the ORM write path and the SQL lease comparison across both DST offsets.
        for (const iso of ["2026-01-15T12:00:00.000Z", "2026-07-15T12:00:00.000Z"]) {
          const claimedAt = new Date(iso);
          await db.notification.update({
            where: { id: row!.id },
            data: { status: "SENDING", claimedAt },
          });
          // Compare the persisted instant directly, without converting back through the adapter.
          const [stored] = await db.$queryRaw<[{ epoch: number }]>`
            SELECT (extract(epoch FROM claimed_at) * 1000)::float8 AS epoch
            FROM notifications WHERE id = ${row!.id}::uuid
          `;
          expect(stored.epoch).toBe(claimedAt.getTime());
        }
        await db.notification.update({
          where: { id: row!.id },
          data: { claimedAt: new Date(Date.now() - 10 * MIN) },
        });
        const result = await dispatchNotifications(db, new FakeNotifier(), { leaseMs: 5 * MIN });
        expect(result.sent).toBe(1);
      } finally {
        await db.$disconnect();
      }
    });

    it("take over a row whose dispatcher died (lease expired), but leave a fresh claim alone", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      await subscribe(alice.id);
      await shipOrder(storeA.id);
      const [row] = await notifications();
      const notifier = new FakeNotifier();

      await ctx.db.notification.update({ where: { id: row!.id }, data: { status: "SENDING", claimedAt: new Date() } });
      expect(await dispatchNotifications(ctx.db, notifier, { leaseMs: 5 * MIN })).toMatchObject({ sent: 0 });

      await ctx.db.notification.update({ where: { id: row!.id }, data: { claimedAt: new Date(Date.now() - 10 * MIN) } });
      expect(await dispatchNotifications(ctx.db, notifier, { leaseMs: 5 * MIN })).toMatchObject({ sent: 1 });
    });
  });
});

describe("shippedEmail", () => {
  it("escapes the store name, customer name and order number in the HTML, and keeps the subject plain", () => {
    const mail = shippedEmail({ storeName: `Bob's <script>alert(1)</script> Shop`, orderNumber: `7"><img src=x>`, customerName: `<b>Ada</b>` });
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<img");
    expect(mail.html).not.toContain("<b>Ada</b>");
    expect(mail.html).toContain("&lt;b&gt;Ada&lt;/b&gt;");
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.text).toContain("Ada");
  });

  it("greets generically when there is no name", () => {
    expect(shippedEmail({ storeName: "Alpha Shop", orderNumber: "727", customerName: null }).text).toMatch(/^Hi,/);
  });

  it("strips line breaks from the subject so a hostile order number cannot inject headers", () => {
    expect(shippedEmail({ storeName: "S", orderNumber: "1\r\nBcc: x@y.z", customerName: null }).subject).not.toMatch(/[\r\n]/);
  });
});

describe("ResendNotifier", () => {
  const email = { to: "ada@example.test", subject: "Shipped", html: "<p>hi</p>", text: "hi", idempotencyKey: "shipped/abc" };

  it("posts to /emails with the key as Idempotency-Key and the API key as a bearer token", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const notifier = new ResendNotifier({
      apiKey: "re_test_fake_key",
      from: "Boxtopus <orders@example.test>",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init ?? {} });
        return new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
      },
    });
    await notifier.send(email);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.resend.com/emails");
    const headers = new Headers(calls[0]?.init.headers);
    expect(headers.get("authorization")).toBe("Bearer re_test_fake_key");
    expect(headers.get("idempotency-key")).toBe("shipped/abc");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      from: "Boxtopus <orders@example.test>",
      to: ["ada@example.test"],
      subject: "Shipped",
      html: "<p>hi</p>",
      text: "hi",
    });
  });

  it("throws on a non-2xx answer without putting the response body or the recipient in the message", async () => {
    const notifier = new ResendNotifier({
      apiKey: "re_test_fake_key",
      from: "orders@example.test",
      fetch: async () => new Response(JSON.stringify({ message: "invalid recipient ada@example.test" }), { status: 422 }),
    });
    const error = await notifier.send(email).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error?.message).toContain("422");
    expect(error?.message).not.toContain("ada@example.test");
  });

  it("turns a network failure into an error that has no address in it", async () => {
    const notifier = new ResendNotifier({
      apiKey: "re_test_fake_key",
      from: "orders@example.test",
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(notifier.send(email)).rejects.toThrow(/resend/i);
  });
});

describe("sending right after a webhook", () => {
  const notifier = new FakeNotifier();
  const ctx = useTestApp({ notifier, limits: { webhooks: { windowMs: 60_000, limit: 1_000 } } });

  it("a WooCommerce webhook that ships an order is answered, and the email goes out without waiting for the sweep", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await ctx.db.subscription.create({ data: { userId: alice.id, stripeSubscriptionId: "sub_kick", stripeStatus: "active" } });
    await ctx.db.store.update({ where: { id: storeA.id }, data: { wooWebhookSecretEnc: encryptSecret("kick-secret", TEST_SECRETS_KEY, `${storeA.id}:webhook`) } });
    const deliver = (payload: unknown) => {
      const body = JSON.stringify(payload);
      return request(ctx.app)
        .post(`/webhooks/woocommerce/${storeA.id}`)
        .set("Content-Type", "application/json")
        .set("X-WC-Webhook-Topic", "order.updated")
        .set("X-WC-Webhook-Signature", createHmac("sha256", "kick-secret").update(body).digest("base64"))
        .send(body);
    };

    expect((await deliver(wooOrder({ date_modified_gmt: gmt(20 * MIN) }))).status).toBe(200);
    expect(notifier.sent).toHaveLength(0);
    expect((await deliver(wooOrder({ status: "shipped", date_modified_gmt: gmt(1 * MIN) }))).status).toBe(200);

    await vi.waitFor(() => expect(notifier.sent).toHaveLength(1), { timeout: 3000 });
    expect(notifier.sent[0]?.to).toBe("ada.lovelace@example.test");
  });
});
