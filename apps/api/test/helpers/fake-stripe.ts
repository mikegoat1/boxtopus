/** A Stripe Subscription as the API returns it (API version 2026-11-18): period dates live on the ITEMS, not the subscription. */
export function stripeSubscription(overrides: Record<string, unknown> = {}) {
  return {
    id: "sub_123",
    object: "subscription",
    customer: "cus_123",
    status: "active",
    cancel_at_period_end: false,
    cancel_at: null,
    items: {
      object: "list",
      data: [
        {
          id: "si_123",
          current_period_start: 1_800_000_000,
          current_period_end: 1_802_592_000,
          price: { id: "price_123", object: "price" },
        },
      ],
    },
    ...overrides,
  };
}
