import { describe, expect, it } from "vitest";
import { checkoutNotice, describeBilling, safeStripeUrl, type BillingStatus } from "./billing-view";

const base: BillingStatus = { hasAccess: false, warning: null, status: null, currentPeriodEnd: null, cancelsAt: null, canManage: true };

describe("describeBilling", () => {
  it("offers a subscription to an owner with none, and explains the locked features", () => {
    expect(describeBilling(base)).toMatchObject({ level: "info", action: "subscribe", title: "Not subscribed" });
  });

  it("tells staff to ask the owner instead of offering a button they cannot use", () => {
    const view = describeBilling({ ...base, canManage: false });
    expect(view.action).toBe("none");
    expect(view.detail).toMatch(/owner/i);
  });

  it("is OK and offers the portal when active", () => {
    const view = describeBilling({ ...base, hasAccess: true, status: "active", currentPeriodEnd: "2027-01-10T00:00:00.000Z" });
    expect(view).toMatchObject({ level: "ok", action: "manage" });
    expect(view.detail).toContain("2027");
  });

  it("warns on a failed payment, says access continues, and sends the owner to update the card", () => {
    const view = describeBilling({ ...base, hasAccess: true, status: "past_due", warning: "PAYMENT_FAILED" });
    expect(view).toMatchObject({ level: "warn", action: "manage" });
    expect(view.detail).toMatch(/payment/i);
  });

  it("warns that a cancelling subscription ends on a date", () => {
    const view = describeBilling({ ...base, hasAccess: true, status: "active", warning: "CANCELLING", cancelsAt: "2027-01-10T00:00:00.000Z" });
    expect(view).toMatchObject({ level: "warn", action: "manage" });
    expect(view.detail).toContain("2027");
  });

  it("lets a lapsed owner subscribe again, and still offers the portal to manage an old customer record", () => {
    for (const status of ["canceled", "unpaid", "incomplete_expired"]) {
      expect(describeBilling({ ...base, status })).toMatchObject({ level: "warn", action: "subscribe" });
    }
  });

  it("does not call an unfinished first payment an ended subscription", () => {
    expect(describeBilling({ ...base, status: "incomplete" })).toMatchObject({ title: "Payment not completed", action: "subscribe" });
  });

  it("treats an unknown status as no access rather than guessing", () => {
    expect(describeBilling({ ...base, status: "some_future_status" })).toMatchObject({ action: "subscribe" });
  });

  it("does not crash on a garbage date", () => {
    expect(() => describeBilling({ ...base, hasAccess: true, status: "active", currentPeriodEnd: "nope" })).not.toThrow();
  });
});

describe("checkoutNotice", () => {
  it("says a returning payment is being confirmed, because the subscription arrives by webhook a moment later", () => {
    expect(checkoutNotice("success", false)).toMatch(/confirming/i);
  });
  it("does not claim success once the subscription is already active", () => {
    expect(checkoutNotice("success", true)).toMatch(/thank/i);
  });
  it("acknowledges a cancelled checkout, and ignores anything else", () => {
    expect(checkoutNotice("cancelled", false)).toMatch(/cancel/i);
    expect(checkoutNotice("whatever", false)).toBeNull();
    expect(checkoutNotice(undefined, false)).toBeNull();
  });
});

describe("safeStripeUrl", () => {
  it("accepts only https addresses on a Stripe host", () => {
    expect(safeStripeUrl("https://checkout.stripe.com/c/pay/cs_test_123")).toBe("https://checkout.stripe.com/c/pay/cs_test_123");
    expect(safeStripeUrl("https://billing.stripe.com/p/session/test_123")).toBe("https://billing.stripe.com/p/session/test_123");
  });
  it("refuses anything else: other hosts, look-alikes, http, javascript:, garbage", () => {
    for (const bad of ["https://evil.test/", "https://checkout.stripe.com.evil.test/", "http://checkout.stripe.com/", "javascript:alert(1)", "not a url", "", "https://stripe.com@evil.test/"]) {
      expect(safeStripeUrl(bad), bad).toBeNull();
    }
  });
});
