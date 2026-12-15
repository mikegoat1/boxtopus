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

import Stripe from "stripe";
import { createStripeGateway, type BillingDeps, type StripeGateway } from "../../src/modules/billing/stripe-api.js";

export const TEST_STRIPE_SECRET_KEY = "sk_test_fake_key_for_unit_tests";
export const TEST_STRIPE_WEBHOOK_SECRET = "whsec_test_secret_for_unit_tests";

/** Sign a payload exactly like Stripe does, fully offline. */
export function signStripePayload(payload: string, secret = TEST_STRIPE_WEBHOOK_SECRET): string {
  return new Stripe(TEST_STRIPE_SECRET_KEY).webhooks.generateTestHeaderString({ payload, secret });
}

export function stripeEvent(type: string, object: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  return {
    id: `evt_${Math.random().toString(36).slice(2, 12)}`,
    object: "event",
    type,
    livemode: false,
    created: 1_800_000_000,
    data: { object },
    ...overrides,
  };
}

export const TEST_PRICE_ID = "price_test_123";
export const TEST_RETURN_BASE_URL = "http://localhost:3000";

type CreateCustomer = StripeGateway["createCustomer"];
type CreateCheckoutSession = StripeGateway["createCheckoutSession"];
type CreatePortalSession = StripeGateway["createPortalSession"];

const unexpected = (name: string) => async (): Promise<never> => {
  throw new Error(`unexpected call to stripe.${name} in this test`);
};

/**
 * The REAL signature check (stripe-node's constructEvent) with only the network calls replaced.
 * `retrieve` receives the subscription id and returns what Stripe's API would return right now.
 * The customer/checkout/portal calls throw unless a test provides them, so a test never calls Stripe by accident.
 */
export function fakeStripeGateway(
  retrieve: (id: string) => Promise<unknown>,
  options: { livemode?: boolean; createCustomer?: CreateCustomer; createCheckoutSession?: CreateCheckoutSession; createPortalSession?: CreatePortalSession } = {},
): StripeGateway {
  const real = createStripeGateway({ secretKey: TEST_STRIPE_SECRET_KEY, webhookSecret: TEST_STRIPE_WEBHOOK_SECRET });
  return {
    ...real,
    livemode: options.livemode ?? false,
    retrieveSubscription: retrieve,
    createCustomer: options.createCustomer ?? unexpected("createCustomer"),
    createCheckoutSession: options.createCheckoutSession ?? unexpected("createCheckoutSession"),
    createPortalSession: options.createPortalSession ?? unexpected("createPortalSession"),
  };
}

export function testBilling(stripe: StripeGateway): BillingDeps {
  return { stripe, priceId: TEST_PRICE_ID, returnBaseUrl: TEST_RETURN_BASE_URL };
}
