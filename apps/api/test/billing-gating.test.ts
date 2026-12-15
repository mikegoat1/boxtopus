import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { requireAuth } from "../src/http/require-auth.js";
import { requireStoreMember } from "../src/http/require-store-member.js";
import { errorHandler } from "../src/http/error-handler.js";
import { requireSubscription } from "../src/modules/billing/require-subscription.js";
import { addMember, createWorld } from "./helpers/factories.js";
import { useTestApp } from "./helpers/app.js";
import { loginAgent } from "./helpers/session.js";
import { Role } from "@boxtopus/db";

describe("billing: gating paid features on the store owner's subscription", () => {
  const ctx = useTestApp();

  /** A stand-in paid route behind the real middleware chain (the real paid routes arrive in later steps). */
  function paidApp() {
    const app = express();
    app.get(
      "/stores/:storeId/paid",
      requireAuth(ctx.db, ctx.config),
      requireStoreMember(ctx.db),
      requireSubscription(ctx.db),
      (_req, res) => res.json({ ok: true, billing: res.locals["billing"] }),
    );
    app.use(errorHandler);
    return app;
  }
  async function cookieFor(user: { email: string; password: string | null }) {
    const res = await request(ctx.app).post("/auth/login").set("Origin", "http://localhost:3000").send(user);
    return (res.headers["set-cookie"] as unknown as string[]).map((c) => c.split(";")[0]).join("; ");
  }
  const getPaid = async (user: { email: string; password: string | null }, storeId: string) =>
    request(paidApp()).get(`/stores/${storeId}/paid`).set("Cookie", await cookieFor(user));
  const subscribe = (userId: string, stripeStatus: string, extra: object = {}) =>
    ctx.db.subscription.create({ data: { userId, stripeSubscriptionId: `sub_${userId}`, stripeStatus, ...extra } });

  it("is 402 when the owner has no subscription, and says why", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    const res = await getPaid(alice, storeA.id);
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe("subscription_required");
  });

  it("needs a session and membership first (401, and 404 for a store you are not in)", async () => {
    const { alice, carol, storeA } = await createWorld(ctx.db);
    await subscribe(alice.id, "active");
    expect((await request(paidApp()).get(`/stores/${storeA.id}/paid`)).status).toBe(401);
    expect((await getPaid(carol, storeA.id)).status).toBe(404);
  });

  it.each(["active", "trialing", "past_due"])("lets everyone in the store through while the owner is %s", async (status) => {
    const { alice, bob, storeA } = await createWorld(ctx.db);
    await subscribe(alice.id, status);
    expect((await getPaid(alice, storeA.id)).status).toBe(200);
    expect((await getPaid(bob, storeA.id)).status).toBe(200); // staff ride on the owner's subscription
  });

  it.each(["canceled", "unpaid", "incomplete", "incomplete_expired", "paused", "some_future_status"])("locks everyone out while the owner is %s", async (status) => {
    const { alice, bob, storeA } = await createWorld(ctx.db);
    await subscribe(alice.id, status);
    expect((await getPaid(alice, storeA.id)).status).toBe(402);
    expect((await getPaid(bob, storeA.id)).status).toBe(402);
  });

  it("uses the STORE OWNER's subscription, not the caller's own", async () => {
    const { alice, bob, storeA } = await createWorld(ctx.db);
    await subscribe(bob.id, "active"); // staff paying for themselves does not unlock someone else's store
    expect((await getPaid(bob, storeA.id)).status).toBe(402);
    await subscribe(alice.id, "active");
    expect((await getPaid(bob, storeA.id)).status).toBe(200);
  });

  it("one owner's subscription covers all their stores and nobody else's", async () => {
    const { alice, carol, storeA, storeB } = await createWorld(ctx.db);
    const second = await ctx.db.store.create({ data: { ownerId: alice.id, name: "Alpha Two" } });
    await ctx.db.storeMember.create({ data: { storeId: second.id, userId: alice.id, role: Role.OWNER } });
    await subscribe(alice.id, "active");
    expect((await getPaid(alice, storeA.id)).status).toBe(200);
    expect((await getPaid(alice, second.id)).status).toBe(200);
    expect((await getPaid(carol, storeB.id)).status).toBe(402);
  });

  it("hands the warning to the handler: PAYMENT_FAILED when past_due", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    await subscribe(alice.id, "past_due");
    const res = await getPaid(alice, storeA.id);
    expect(res.body.billing).toEqual({ hasAccess: true, warning: "PAYMENT_FAILED" });
  });
});

describe("GET /stores/:storeId/billing", () => {
  const ctx = useTestApp();

  it("needs a session and membership", async () => {
    const { carol, storeA } = await createWorld(ctx.db);
    expect((await request(ctx.app).get(`/stores/${storeA.id}/billing`)).status).toBe(401);
    expect((await (await loginAgent(ctx.app, carol)).get(`/stores/${storeA.id}/billing`)).status).toBe(404);
  });

  it("with no subscription: no access, nothing to show, and only the owner can manage", async () => {
    const { alice, bob, storeA } = await createWorld(ctx.db);
    const asOwner = await (await loginAgent(ctx.app, alice)).get(`/stores/${storeA.id}/billing`);
    expect(asOwner.status).toBe(200);
    expect(asOwner.body).toEqual({ hasAccess: false, warning: null, status: null, currentPeriodEnd: null, cancelsAt: null, canManage: true });
    const asStaff = await (await loginAgent(ctx.app, bob)).get(`/stores/${storeA.id}/billing`);
    expect(asStaff.body.canManage).toBe(false);
  });

  it("reports the owner's subscription to every member", async () => {
    const { alice, bob, storeA } = await createWorld(ctx.db);
    const end = new Date("2027-01-15T00:00:00.000Z");
    await ctx.db.subscription.create({ data: { userId: alice.id, stripeSubscriptionId: "sub_1", stripeStatus: "active", currentPeriodEnd: end, cancelAtPeriodEnd: true } });
    const res = await (await loginAgent(ctx.app, bob)).get(`/stores/${storeA.id}/billing`);
    expect(res.body).toEqual({ hasAccess: true, warning: "CANCELLING", status: "active", currentPeriodEnd: end.toISOString(), cancelsAt: end.toISOString(), canManage: false });
  });

  it("shows a scheduled cancel_at, and a payment problem as a warning", async () => {
    const { alice, storeA } = await createWorld(ctx.db);
    const at = new Date("2027-02-01T00:00:00.000Z");
    await ctx.db.subscription.create({ data: { userId: alice.id, stripeSubscriptionId: "sub_1", stripeStatus: "past_due", cancelAt: at } });
    const res = await (await loginAgent(ctx.app, alice)).get(`/stores/${storeA.id}/billing`);
    expect(res.body).toMatchObject({ hasAccess: true, warning: "PAYMENT_FAILED", status: "past_due", cancelsAt: at.toISOString() });
  });

  it("a user who is only staff elsewhere still sees THIS store's owner, not their own", async () => {
    const { bob, carol, storeB } = await createWorld(ctx.db);
    await addMember(ctx.db, storeB.id, bob.id, Role.STAFF);
    await ctx.db.subscription.create({ data: { userId: bob.id, stripeSubscriptionId: "sub_bob", stripeStatus: "active" } });
    await ctx.db.subscription.create({ data: { userId: carol.id, stripeSubscriptionId: "sub_carol", stripeStatus: "canceled" } });
    const res = await (await loginAgent(ctx.app, bob)).get(`/stores/${storeB.id}/billing`);
    expect(res.body).toMatchObject({ hasAccess: false, status: "canceled" });
  });
});
