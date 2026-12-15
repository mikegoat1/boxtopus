import { describe, expect, it } from "vitest";
import { accessFor, hasAccess } from "../src/modules/billing/access.js";

describe("hasAccess: derived from Stripe's raw status text, never stored", () => {
  it("grants access while paid, trialing, or in the past_due grace period", () => {
    for (const s of ["active", "trialing", "past_due"]) expect(hasAccess(s), s).toBe(true);
  });

  it("denies access for every other documented status", () => {
    for (const s of ["incomplete", "incomplete_expired", "paused", "unpaid", "canceled"]) expect(hasAccess(s), s).toBe(false);
  });

  it("denies a status we have never seen (a new Stripe value must not unlock paid features)", () => {
    expect(hasAccess("some_future_status")).toBe(false);
    expect(hasAccess("")).toBe(false);
  });
});

describe("accessFor: what the UI and gating middleware need", () => {
  it("no subscription row means no access and no warning", () => {
    expect(accessFor(null)).toEqual({ hasAccess: false, warning: null });
  });

  it("an active subscription has access and no warning", () => {
    expect(accessFor({ stripeStatus: "active", willCancel: false })).toEqual({ hasAccess: true, warning: null });
  });

  it("past_due keeps access but warns about the failed payment", () => {
    expect(accessFor({ stripeStatus: "past_due", willCancel: false })).toEqual({ hasAccess: true, warning: "PAYMENT_FAILED" });
  });

  it("a pending cancellation keeps access and warns", () => {
    expect(accessFor({ stripeStatus: "active", willCancel: true })).toEqual({ hasAccess: true, warning: "CANCELLING" });
  });

  it("a failed payment outranks a pending cancellation", () => {
    expect(accessFor({ stripeStatus: "past_due", willCancel: true }).warning).toBe("PAYMENT_FAILED");
  });

  it("canceled or unpaid has no access and no warning (nothing left to warn about)", () => {
    expect(accessFor({ stripeStatus: "canceled", willCancel: false })).toEqual({ hasAccess: false, warning: null });
    expect(accessFor({ stripeStatus: "unpaid", willCancel: true })).toEqual({ hasAccess: false, warning: null });
  });
});
