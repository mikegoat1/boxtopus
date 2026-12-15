import { describe, expect, it } from "vitest";
import { parseStripeSubscription } from "../src/modules/billing/mapper.js";
import { stripeSubscription } from "./helpers/fake-stripe.js";

describe("parseStripeSubscription", () => {
  it("maps the fields we store", () => {
    expect(parseStripeSubscription(stripeSubscription())).toEqual({
      stripeCustomerId: "cus_123",
      stripeSubscriptionId: "sub_123",
      stripePriceId: "price_123",
      stripeStatus: "active",
      currentPeriodEnd: new Date(1_802_592_000 * 1000),
      cancelAtPeriodEnd: false,
      cancelAt: null,
      willCancel: false,
    });
  });

  it("reads the period end from the first item (it is not on the subscription any more)", () => {
    const sub = stripeSubscription({ current_period_end: 1 }); // a stale top-level field must be ignored
    expect(parseStripeSubscription(sub).currentPeriodEnd).toEqual(new Date(1_802_592_000 * 1000));
  });

  it("has a null period end and price when there are no items", () => {
    const m = parseStripeSubscription(stripeSubscription({ items: { data: [] } }));
    expect(m.currentPeriodEnd).toBeNull();
    expect(m.stripePriceId).toBeNull();
  });

  it("accepts an expanded customer object", () => {
    expect(parseStripeSubscription(stripeSubscription({ customer: { id: "cus_999", object: "customer" } })).stripeCustomerId).toBe("cus_999");
  });

  it("treats cancel_at_period_end as a pending cancellation", () => {
    const m = parseStripeSubscription(stripeSubscription({ cancel_at_period_end: true }));
    expect(m.cancelAtPeriodEnd).toBe(true);
    expect(m.willCancel).toBe(true);
  });

  it("treats a set cancel_at as a pending cancellation even when cancel_at_period_end is false", () => {
    const m = parseStripeSubscription(stripeSubscription({ cancel_at: 1_805_000_000 }));
    expect(m.cancelAtPeriodEnd).toBe(false);
    expect(m.cancelAt).toEqual(new Date(1_805_000_000 * 1000));
    expect(m.willCancel).toBe(true);
  });

  it("keeps an unknown status as raw text instead of failing", () => {
    expect(parseStripeSubscription(stripeSubscription({ status: "brand_new_status" })).stripeStatus).toBe("brand_new_status");
  });

  it("rejects junk loudly", () => {
    for (const bad of [null, "x", {}, stripeSubscription({ id: "" }), stripeSubscription({ customer: null }), stripeSubscription({ status: undefined })]) {
      expect(() => parseStripeSubscription(bad)).toThrow();
    }
  });
});
