import { createHmac } from "node:crypto";
import request from "supertest";
import { expect, it } from "vitest";
import { MockProvider } from "../src/modules/ai/provider.js";
import { dispatchNotifications } from "../src/modules/notifications/dispatch.js";
import { encryptSecret } from "../src/modules/woo/crypto.js";
import { wooOrder } from "./fixtures/woo-order.js";
import { TEST_ORIGIN, useTestApp } from "./helpers/app.js";
import { createWorld } from "./helpers/factories.js";
import { FakeNotifier } from "./helpers/fake-notifier.js";
import { fakeStripeGateway, signStripePayload, stripeEvent, stripeSubscription, testBilling } from "./helpers/fake-stripe.js";
import { loginAgent } from "./helpers/session.js";
import { TEST_SECRETS_KEY } from "./test-env.js";

const model = new MockProvider();
let subscription = stripeSubscription();
const ctx = useTestApp({
  billing: testBilling(fakeStripeGateway(async () => subscription)),
  ai: { provider: model, limit: { windowMs: 60_000, limit: 100 } },
});

it("follows one shop from subscription through shipment, draft approval and cancellation", async () => {
  const { alice, storeA } = await createWorld(ctx.db);
  const mail = new FakeNotifier();
  const secret = "store-lifecycle-fixture";
  subscription = stripeSubscription();
  await ctx.db.user.update({ where: { id: alice.id }, data: { stripeCustomerId: subscription.customer } });
  await ctx.db.store.update({
    where: { id: storeA.id },
    data: { wooWebhookSecretEnc: encryptSecret(secret, TEST_SECRETS_KEY, `${storeA.id}:webhook`) },
  });
  const syncPlan = (topic: string) => {
    const body = JSON.stringify(stripeEvent(topic, subscription));
    return request(ctx.app).post("/webhooks/stripe").set("Content-Type", "application/json")
      .set("Stripe-Signature", signStripePayload(body)).send(body).expect(200);
  };
  const syncOrder = (status: string, minutesAgo: number) => {
    const date = new Date(Date.now() - minutesAgo * 60_000).toISOString().slice(0, 19);
    const body = JSON.stringify(wooOrder({ status, date_modified_gmt: date }));
    return request(ctx.app).post(`/webhooks/woocommerce/${storeA.id}`).set("Content-Type", "application/json")
      .set("X-WC-Webhook-Topic", "order.updated")
      .set("X-WC-Webhook-Signature", createHmac("sha256", secret).update(body).digest("base64"))
      .send(body).expect(200);
  };

  await syncPlan("customer.subscription.created");
  await syncOrder("processing", 20);
  await syncOrder("shipped", 2);
  await dispatchNotifications(ctx.db, mail);
  await syncOrder("shipped", 1);
  await dispatchNotifications(ctx.db, mail);
  const order = await ctx.db.order.findFirstOrThrow({ where: { storeId: storeA.id } });
  expect(mail.sent).toHaveLength(1);
  expect(mail.sent[0]?.idempotencyKey).toBe(`shipped/${order.id}`);

  const agent = await loginAgent(ctx.app, alice);
  const draft = () => agent.post(`/stores/${storeA.id}/ai/draft-reply`)
    .set("Origin", TEST_ORIGIN).send({ orderId: order.id, message: "Has my order shipped?" });
  const response = await draft().expect(200);
  expect(response.body).toMatchObject({ requiresApproval: true, orderNumber: order.number });
  expect(model.calls).toHaveLength(1);

  subscription = stripeSubscription({ status: "canceled" });
  await syncPlan("customer.subscription.deleted");
  await draft().expect(402);
  expect(model.calls).toHaveLength(1);
  expect(mail.sent).toHaveLength(1);
});
