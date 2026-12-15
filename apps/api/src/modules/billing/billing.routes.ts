import { Router } from "express";
import type { Db } from "@boxtopus/db";
import type { AuthConfig } from "../auth/config.js";
import { forbidden, HttpError } from "../../http/errors.js";
import { getUser } from "../../http/locals.js";
import { requireAuth } from "../../http/require-auth.js";
import { hasAccess } from "./access.js";
import type { BillingDeps } from "./stripe-api.js";

/**
 * Starting and managing the subscription. Billing belongs to the account that OWNS stores (stores.owner_id), not to
 * staff, so every route here is for owners only. Who is paying is decided by the session alone: no id, price or
 * address from the request is ever read, so a caller can only ever open their own customer, at our own price,
 * returning to our own pages.
 */
export function billingRouter(db: Db, config: AuthConfig, billing: BillingDeps): Router {
  const router = Router();
  const auth = requireAuth(db, config);
  const { stripe } = billing;

  /** Billing is for people who own at least one store. */
  const requireOwner = async (userId: string): Promise<void> => {
    const owned = await db.store.findFirst({ where: { ownerId: userId }, select: { id: true } });
    if (!owned) throw forbidden("Only a store owner can manage billing");
  };

  /** A Stripe failure is our problem, not the caller's: log the real reason, tell the client nothing specific. */
  const unavailable = () => new HttpError(502, "billing_unavailable", "Billing is temporarily unavailable. Try again shortly.");

  router.post("/billing/checkout", auth, async (req, res) => {
    const user = getUser(res);
    await requireOwner(user.id);

    const row = await db.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { stripeCustomerId: true, subscription: { select: { stripeStatus: true } } },
    });
    // Two live subscriptions for one owner would bill them twice. Someone who already has access manages it in the portal.
    if (row.subscription && hasAccess(row.subscription.stripeStatus)) {
      throw new HttpError(409, "already_subscribed", "You already have a subscription. Manage it from the billing portal.");
    }

    let customerId = row.stripeCustomerId;
    if (!customerId) {
      let created: { id: string };
      try {
        // The key comes from the user id alone (an internal UUID, never an email or name). A retry or double click
        // gets the same Stripe customer back.
        created = await stripe.createCustomer({ userId: user.id, email: user.email, name: user.name }, `boxtopus-customer-${user.id}`);
      } catch (err) {
        req.log.error({ err }, "stripe: creating the customer failed");
        throw unavailable();
      }
      // Save BEFORE sending the owner to Stripe, so the first subscription event can already be matched to them.
      // Only fill an empty slot: if a parallel request got there first, ITS customer wins and we use that one.
      await db.user.updateMany({ where: { id: user.id, stripeCustomerId: null }, data: { stripeCustomerId: created.id } });
      const saved = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { stripeCustomerId: true } });
      if (!saved.stripeCustomerId) throw new Error("the Stripe customer was not saved");
      customerId = saved.stripeCustomerId;
    }

    try {
      const session = await stripe.createCheckoutSession({
        customerId,
        userId: user.id,
        priceId: billing.priceId,
        successUrl: `${billing.returnBaseUrl}/billing?checkout=success`,
        cancelUrl: `${billing.returnBaseUrl}/billing?checkout=cancelled`,
      });
      res.json({ url: session.url });
    } catch (err) {
      req.log.error({ err }, "stripe: creating the checkout session failed");
      throw unavailable();
    }
  });

  router.post("/billing/portal", auth, async (req, res) => {
    const user = getUser(res);
    await requireOwner(user.id);

    const row = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { stripeCustomerId: true } });
    if (!row.stripeCustomerId) {
      throw new HttpError(409, "no_billing_account", "There is no billing account yet. Start a subscription first.");
    }

    try {
      const session = await stripe.createPortalSession({ customerId: row.stripeCustomerId, returnUrl: `${billing.returnBaseUrl}/billing` });
      res.json({ url: session.url });
    } catch (err) {
      req.log.error({ err }, "stripe: creating the portal session failed");
      throw unavailable();
    }
  });

  return router;
}
