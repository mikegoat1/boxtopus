import Stripe from "stripe";

/**
 * The only two things we need from Stripe, behind an interface so tests replace the network call while still
 * running the REAL signature check. The SDK pins its own API version (never set apiVersion by hand); event payload
 * shapes follow the webhook endpoint's version, which is why the processor re-fetches instead of trusting payloads.
 */
export interface StripeGateway {
  /** True when configured with a live-mode key. Events from the other mode are skipped, never applied. */
  livemode: boolean;
  /** Verifies the Stripe-Signature over the RAW body (default 300 s tolerance) and returns the parsed event. Throws on any failure. */
  constructEvent(rawBody: Buffer, signature: string): unknown;
  /** The subscription as Stripe has it right now. */
  retrieveSubscription(id: string): Promise<unknown>;
}

export interface BillingDeps {
  stripe: StripeGateway;
}

export function createStripeGateway(config: { secretKey: string; webhookSecret: string }): StripeGateway {
  const stripe = new Stripe(config.secretKey, { maxNetworkRetries: 2, timeout: 10_000 });
  return {
    livemode: /^(sk|rk)_live_/.test(config.secretKey),
    constructEvent: (rawBody, signature) => stripe.webhooks.constructEvent(rawBody, signature, config.webhookSecret),
    retrieveSubscription: (id) => stripe.subscriptions.retrieve(id),
  };
}
