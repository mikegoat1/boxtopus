import { z } from "zod";

/**
 * The slice of a Stripe Subscription we use (API version 2026-11-18).
 * Period dates are on the ITEMS, not the subscription (moved in API 2025-03-31). We run one price per subscription, so the first item is the one.
 */
const StripeSubscriptionSchema = z.object({
  id: z.string().min(1),
  customer: z.union([z.string().min(1), z.object({ id: z.string().min(1) }).loose()]),
  status: z.string().min(1), // raw text on purpose: an unknown future status must not fail parsing
  cancel_at_period_end: z.boolean().default(false),
  cancel_at: z.number().int().nullish(),
  items: z.object({
    data: z.array(
      z.object({
        current_period_end: z.number().int().nullish(),
        price: z.object({ id: z.string().min(1) }).loose().nullish(),
      }).loose(),
    ),
  }),
});

export interface MappedSubscription {
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  stripePriceId: string | null;
  stripeStatus: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  /** Set when a cancellation is scheduled for a specific time (it can be set while cancel_at_period_end is false). */
  cancelAt: Date | null;
  /** Either field means the subscription will end; the UI warns on this. */
  willCancel: boolean;
}

const fromUnix = (s: number | null | undefined): Date | null => (s == null ? null : new Date(s * 1000));

/** Throws a ZodError on anything that is not a subscription-shaped object. */
export function parseStripeSubscription(raw: unknown): MappedSubscription {
  const s = StripeSubscriptionSchema.parse(raw);
  const item = s.items.data[0];
  const cancelAt = fromUnix(s.cancel_at);
  return {
    stripeCustomerId: typeof s.customer === "string" ? s.customer : s.customer.id,
    stripeSubscriptionId: s.id,
    stripePriceId: item?.price?.id ?? null,
    stripeStatus: s.status,
    currentPeriodEnd: fromUnix(item?.current_period_end),
    cancelAtPeriodEnd: s.cancel_at_period_end,
    cancelAt,
    willCancel: s.cancel_at_period_end || cancelAt !== null,
  };
}
