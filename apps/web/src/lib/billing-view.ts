/** Pure display logic for the billing page, kept apart from React so it is easy to test. */
export interface BillingStatus {
  hasAccess: boolean;
  warning: "PAYMENT_FAILED" | "CANCELLING" | null;
  status: string | null;
  currentPeriodEnd: string | null;
  cancelsAt: string | null;
  canManage: boolean;
}

export interface BillingView {
  level: "ok" | "warn" | "info";
  title: string;
  detail: string;
  /** Which button to show: start a subscription, open the billing portal, or none. */
  action: "subscribe" | "manage" | "none";
}

function day(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(date);
}

export function describeBilling(s: BillingStatus): BillingView {
  const act = (action: BillingView["action"]): BillingView["action"] => (s.canManage ? action : "none");
  const ownerNote = s.canManage ? "" : " Ask the store owner to manage billing.";

  if (!s.hasAccess) {
    const lapsed = s.status !== null;
    const unfinished = s.status === "incomplete"; // checkout was started but the first payment has not completed
    return {
      level: lapsed ? "warn" : "info",
      title: unfinished ? "Payment not completed" : lapsed ? "Subscription ended" : "Not subscribed",
      detail: `The shipped-order emails and the AI assistant need a subscription. Viewing and exporting orders stays free.${ownerNote}`,
      action: act("subscribe"),
    };
  }
  if (s.warning === "PAYMENT_FAILED") {
    return {
      level: "warn",
      title: "Payment failed",
      detail: `The last payment did not go through. Paid features keep working for now; update the payment method to keep them.${ownerNote}`,
      action: act("manage"),
    };
  }
  if (s.warning === "CANCELLING") {
    const when = day(s.cancelsAt);
    return {
      level: "warn",
      title: "Subscription is ending",
      detail: `Paid features stop${when ? ` on ${when}` : " at the end of the current period"}. You can resume it from the billing portal.${ownerNote}`,
      action: act("manage"),
    };
  }
  const renews = day(s.currentPeriodEnd);
  return {
    level: "ok",
    title: "Subscribed",
    detail: renews ? `Paid features are on. The current period ends ${renews}.` : "Paid features are on.",
    action: act("manage"),
  };
}

/** The message shown when Stripe sends the owner back. The subscription itself arrives by webhook, so it can lag a moment. */
export function checkoutNotice(param: string | undefined, hasAccess: boolean): string | null {
  if (param === "success") return hasAccess ? "Thank you. Your subscription is active." : "Thank you. We are confirming your payment with Stripe; this page updates in a few seconds.";
  if (param === "cancelled") return "Checkout was cancelled. You have not been charged.";
  return null;
}

const STRIPE_HOSTS = new Set(["checkout.stripe.com", "billing.stripe.com"]);

/** The API returns a hosted Stripe address. Before the browser is sent there, make sure it really is https on Stripe. */
export function safeStripeUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || !STRIPE_HOSTS.has(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}
