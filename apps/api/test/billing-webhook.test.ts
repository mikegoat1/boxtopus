import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createUser } from "./helpers/factories.js";
import { useTestApp } from "./helpers/app.js";
import { fakeStripeGateway, signStripePayload, stripeEvent, stripeSubscription, testBilling } from "./helpers/fake-stripe.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("POST /webhooks/stripe", () => {
  /** What Stripe's API "currently" returns, by subscription id. Tests change it between deliveries. */
  const stripeNow = new Map<string, unknown>();
  const retrieveCalls: string[] = [];
  let retrieve = async (id: string): Promise<unknown> => {
    retrieveCalls.push(id);
    const sub = stripeNow.get(id);
    if (!sub) throw new Error(`no such subscription ${id}`);
    return sub;
  };
  const ctx = useTestApp({
    billing: testBilling(fakeStripeGateway((id) => retrieve(id))),
    limits: { webhooks: { windowMs: 60_000, limit: 1_000 } },
  });

  beforeEach(() => {
    stripeNow.clear();
    retrieveCalls.length = 0;
  });

  async function owner(customerId = "cus_123") {
    const u = await createUser(ctx.db, { email: `o-${Math.random().toString(36).slice(2)}@example.test`, name: "Owner" });
    await ctx.db.user.update({ where: { id: u.id }, data: { stripeCustomerId: customerId } });
    return u;
  }
  function deliver(event: object, opts: { signature?: string | null; secret?: string } = {}) {
    const body = JSON.stringify(event);
    const req = request(ctx.app).post("/webhooks/stripe").set("Content-Type", "application/json");
    if (opts.signature !== null) req.set("Stripe-Signature", opts.signature ?? signStripePayload(body, opts.secret));
    return req.send(body);
  }
  const subEvent = (type: string, sub = stripeSubscription()) => stripeEvent(type, { id: sub.id, object: "subscription", customer: sub.customer });
  const events = () => ctx.db.webhookEvent.findMany();
  const subs = () => ctx.db.subscription.findMany();

  it("rejects a missing, forged, or wrongly-secreted signature with 400 and stores nothing", async () => {
    await owner();
    stripeNow.set("sub_123", stripeSubscription());
    const ev = subEvent("customer.subscription.updated");
    expect((await deliver(ev, { signature: null })).status).toBe(400);
    expect((await deliver(ev, { signature: "t=1,v1=deadbeef" })).status).toBe(400);
    expect((await deliver(ev, { secret: "whsec_someone_elses" })).status).toBe(400);
    expect(await events()).toHaveLength(0);
    expect(await subs()).toHaveLength(0);
  });

  it("rejects a signed body that is not JSON with 400", async () => {
    const body = "not json at all";
    const res = await request(ctx.app).post("/webhooks/stripe").set("Content-Type", "application/json").set("Stripe-Signature", signStripePayload(body)).send(body);
    expect(res.status).toBe(400);
  });

  it("applies a subscription event: re-fetches from Stripe, stores the subscription, marks the event PROCESSED", async () => {
    const u = await owner();
    stripeNow.set("sub_123", stripeSubscription({ cancel_at: 1_805_000_000 }));
    const res = await deliver(subEvent("customer.subscription.created"));
    expect(res.status).toBe(200);
    const [sub] = await subs();
    expect(sub).toMatchObject({
      userId: u.id,
      stripeSubscriptionId: "sub_123",
      stripePriceId: "price_123",
      stripeStatus: "active",
      cancelAtPeriodEnd: false,
    });
    expect(sub?.currentPeriodEnd).toEqual(new Date(1_802_592_000 * 1000));
    expect(sub?.cancelAt).toEqual(new Date(1_805_000_000 * 1000));
    expect(await events()).toMatchObject([{ source: "STRIPE", storeId: null, topic: "customer.subscription.created", status: "PROCESSED" }]);
  });

  it("trusts Stripe's API, not the event payload (a payload claiming something else is ignored)", async () => {
    await owner();
    stripeNow.set("sub_123", stripeSubscription({ status: "past_due" }));
    const ev = stripeEvent("customer.subscription.updated", { id: "sub_123", object: "subscription", customer: "cus_123", status: "active" });
    await deliver(ev);
    expect((await subs())[0]?.stripeStatus).toBe("past_due");
  });

  it("is idempotent: the same delivery twice leaves one event and one subscription", async () => {
    await owner();
    stripeNow.set("sub_123", stripeSubscription());
    const ev = subEvent("customer.subscription.updated");
    const first = await deliver(ev);
    const second = await deliver(ev);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(second.body).toMatchObject({ duplicate: true });
    expect(await events()).toHaveLength(1);
    expect(await subs()).toHaveLength(1);
  });

  it("converges on Stripe's current state whatever order events arrive in", async () => {
    await owner();
    stripeNow.set("sub_123", stripeSubscription({ status: "active" }));
    await deliver(subEvent("customer.subscription.deleted")); // an OLD event arriving late
    await deliver(subEvent("customer.subscription.created"));
    expect(await subs()).toMatchObject([{ stripeStatus: "active" }]);
  });

  it("skips an event for a customer we do not know, and acknowledges it", async () => {
    stripeNow.set("sub_123", stripeSubscription());
    const res = await deliver(subEvent("customer.subscription.updated"));
    expect(res.status).toBe(200);
    expect(await subs()).toHaveLength(0);
    expect((await events())[0]).toMatchObject({ status: "SKIPPED" });
  });

  it("acknowledges and drops topics we do not handle without storing them", async () => {
    const res = await deliver(stripeEvent("charge.succeeded", { id: "ch_1" }));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ignored: true });
    expect(await events()).toHaveLength(0);
  });

  it("skips an event whose mode (live or test) does not match how this API is configured", async () => {
    await owner();
    stripeNow.set("sub_123", stripeSubscription());
    await deliver(subEvent("customer.subscription.updated", stripeSubscription()), {}); // the gateway here is test mode
    expect(await subs()).toHaveLength(1);
    await ctx.db.subscription.deleteMany();
    await deliver({ ...subEvent("customer.subscription.updated"), id: "evt_live_one", livemode: true });
    expect(await subs()).toHaveLength(0);
    expect((await events()).find((e) => e.externalId === "evt_live_one")).toMatchObject({ status: "SKIPPED" });
  });

  it("uses checkout.session.completed to find the subscription, and ignores one-time payment sessions", async () => {
    const u = await owner();
    stripeNow.set("sub_123", stripeSubscription());
    await deliver(stripeEvent("checkout.session.completed", { id: "cs_1", object: "checkout.session", mode: "subscription", customer: "cus_123", subscription: "sub_123" }));
    expect(await subs()).toMatchObject([{ userId: u.id, stripeSubscriptionId: "sub_123" }]);
    await deliver(stripeEvent("checkout.session.completed", { id: "cs_2", object: "checkout.session", mode: "payment", customer: "cus_123", subscription: null }));
    expect((await events()).map((e) => e.status).sort()).toEqual(["PROCESSED", "SKIPPED"]);
  });

  it("returns 500 and marks the event FAILED when Stripe's API errors, then succeeds when Stripe redelivers", async () => {
    await owner();
    const ev = subEvent("customer.subscription.updated");
    const first = await deliver(ev); // sub_123 is unknown to the fake => the fetch throws
    expect(first.status).toBe(500);
    expect(await events()).toMatchObject([{ status: "FAILED", attempts: 1 }]);
    expect(JSON.stringify(first.body)).not.toContain("sub_123"); // no internals in the response

    stripeNow.set("sub_123", stripeSubscription());
    const retry = await deliver(ev);
    expect(retry.status).toBe(200);
    expect(await events()).toMatchObject([{ status: "PROCESSED" }]);
    expect(await subs()).toHaveLength(1);
  });

  it("serializes concurrent events for one owner: a slow stale fetch cannot overwrite a newer one", async () => {
    await owner();
    let call = 0;
    const original = retrieve;
    retrieve = async (id) => {
      const mine = ++call;
      if (mine === 1) {
        await sleep(300); // the first fetch is slow and returns OLD state...
        return stripeSubscription({ status: "past_due" });
      }
      return stripeSubscription({ status: "active" }); // ...the second fetch (made later) is the truth
    };
    try {
      const [a, b] = await Promise.all([deliver(subEvent("customer.subscription.updated")), deliver(subEvent("customer.subscription.updated"))]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(await subs()).toMatchObject([{ stripeStatus: "active" }]);
    } finally {
      retrieve = original;
    }
  });

  it("does not let a canceled OLD subscription overwrite a newer active one", async () => {
    await owner();
    stripeNow.set("sub_new", stripeSubscription({ id: "sub_new" }));
    stripeNow.set("sub_old", stripeSubscription({ id: "sub_old", status: "canceled" }));
    await deliver(subEvent("customer.subscription.created", stripeSubscription({ id: "sub_new" })));
    await deliver(subEvent("customer.subscription.deleted", stripeSubscription({ id: "sub_old" })));
    expect(await subs()).toMatchObject([{ stripeSubscriptionId: "sub_new", stripeStatus: "active" }]);
    expect((await events()).map((e) => e.status).sort()).toEqual(["PROCESSED", "SKIPPED"]);
  });

  it("skips when the fetched subscription belongs to a different customer than the event named", async () => {
    await owner("cus_123");
    stripeNow.set("sub_123", stripeSubscription({ customer: "cus_other" }));
    await deliver(subEvent("customer.subscription.updated"));
    expect(await subs()).toHaveLength(0);
    expect((await events())[0]).toMatchObject({ status: "SKIPPED" });
  });
});

describe("POST /webhooks/stripe when billing is not configured", () => {
  const ctx = useTestApp();
  it("does not exist", async () => {
    const res = await request(ctx.app).post("/webhooks/stripe").set("Content-Type", "application/json").send("{}");
    expect(res.status).toBe(404);
  });
});
