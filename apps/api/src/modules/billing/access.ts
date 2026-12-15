/**
 * Access is DERIVED from Stripe's raw status text and never stored (Stripe owns that vocabulary).
 * Policy: `past_due` keeps access (grace period, with a warning) until Stripe moves it to `unpaid` or `canceled`.
 * Anything we do not recognise has NO access, so a new Stripe status can never unlock paid features.
 */
const ACCESS_STATUSES: ReadonlySet<string> = new Set(["active", "trialing", "past_due"]);

export function hasAccess(stripeStatus: string): boolean {
  return ACCESS_STATUSES.has(stripeStatus);
}

export type BillingWarning = "PAYMENT_FAILED" | "CANCELLING";

export interface Access {
  hasAccess: boolean;
  warning: BillingWarning | null;
}

/** What the UI and the gating middleware need. `null` means the owner has no subscription row. */
export function accessFor(sub: { stripeStatus: string; willCancel: boolean } | null): Access {
  if (!sub || !hasAccess(sub.stripeStatus)) return { hasAccess: false, warning: null };
  if (sub.stripeStatus === "past_due") return { hasAccess: true, warning: "PAYMENT_FAILED" };
  if (sub.willCancel) return { hasAccess: true, warning: "CANCELLING" };
  return { hasAccess: true, warning: null };
}
