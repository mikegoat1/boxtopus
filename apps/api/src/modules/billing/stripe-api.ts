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
  /**
   * Creates the Stripe customer for a user. The idempotency key makes a retry (or a double click) return the SAME
   * customer instead of a second one; Stripe keeps keys for 24 hours. The user id goes in metadata so an orphan is findable.
   */
  createCustomer(input: { userId: string; email: string; name: string | null }, idempotencyKey: string): Promise<{ id: string }>;
  /** A hosted Checkout page for a new subscription. Resolves to the page address. */
  createCheckoutSession(input: { customerId: string; userId: string; priceId: string; successUrl: string; cancelUrl: string }): Promise<{ url: string }>;
  /** The hosted billing portal (update card, cancel, invoices). Resolves to the page address. */
  createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
}

export interface BillingDeps {
  stripe: StripeGateway;
  /** The one Stripe Price (price_...) the subscription is sold at. */
  priceId: string;
  /** Origin of the web app (no trailing slash). Return addresses are built from this, NEVER from the request. */
  returnBaseUrl: string;
}

export function createStripeGateway(config: { secretKey: string; webhookSecret: string }): StripeGateway {
  const stripe = new Stripe(config.secretKey, { maxNetworkRetries: 2, timeout: 10_000 });
  return {
    livemode: /^(sk|rk)_live_/.test(config.secretKey),
    constructEvent: (rawBody, signature) => stripe.webhooks.constructEvent(rawBody, signature, config.webhookSecret),
    retrieveSubscription: (id) => stripe.subscriptions.retrieve(id),
    async createCustomer(input, idempotencyKey) {
      const customer = await stripe.customers.create(
        { email: input.email, ...(input.name ? { name: input.name } : {}), metadata: { boxtopus_user_id: input.userId } },
        { idempotencyKey },
      );
      return { id: customer.id };
    },
    async createCheckoutSession(input) {
      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        customer: input.customerId,
        client_reference_id: input.userId,
        line_items: [{ price: input.priceId, quantity: 1 }],
        subscription_data: { metadata: { boxtopus_user_id: input.userId } },
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
      });
      if (!session.url) throw new Error("Stripe returned a Checkout Session without a url");
      return { url: session.url };
    },
    async createPortalSession(input) {
      const session = await stripe.billingPortal.sessions.create({ customer: input.customerId, return_url: input.returnUrl });
      return { url: session.url };
    },
  };
}
