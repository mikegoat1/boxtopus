import type { Request, RequestHandler, Response } from "express";
import type { Db } from "@boxtopus/db";
import { HttpError } from "../../http/errors.js";
import { getTenant } from "../../http/locals.js";
import { accessFor, type Access } from "./access.js";

/** The store OWNER's subscription, reduced to what access decisions need. null = the owner has none. */
export async function loadOwnerAccess(db: Pick<Db, "store">, storeId: string): Promise<{ access: Access; status: string | null; currentPeriodEnd: Date | null; cancelsAt: Date | null }> {
  const store = await db.store.findUniqueOrThrow({
    where: { id: storeId },
    select: { owner: { select: { subscription: { select: { stripeStatus: true, currentPeriodEnd: true, cancelAt: true, cancelAtPeriodEnd: true } } } } },
  });
  const sub = store.owner.subscription;
  if (!sub) return { access: accessFor(null), status: null, currentPeriodEnd: null, cancelsAt: null };
  const cancelsAt = sub.cancelAt ?? (sub.cancelAtPeriodEnd ? sub.currentPeriodEnd : null);
  return {
    access: accessFor({ stripeStatus: sub.stripeStatus, willCancel: sub.cancelAtPeriodEnd || sub.cancelAt !== null }),
    status: sub.stripeStatus,
    currentPeriodEnd: sub.currentPeriodEnd,
    cancelsAt,
  };
}

/**
 * Gate for paid features. Run it AFTER requireStoreMember. A store is covered by its OWNER's subscription (stores.owner_id),
 * whoever in the store makes the request, so staff are never asked to pay. The store comes from res.locals.tenant only.
 *
 * No subscription, or one without access -> 402 subscription_required. This fails CLOSED: with billing switched off
 * (no Stripe config) no subscription rows are ever written, so paid features stay locked rather than open to everyone.
 * A past_due owner keeps access during the grace period; the warning is on res.locals.billing for handlers that want it.
 */
export function requireSubscription(db: Db): RequestHandler {
  return async (_req: Request, res: Response, next) => {
    const { access } = await loadOwnerAccess(db, getTenant(res).storeId);
    if (!access.hasAccess) {
      throw new HttpError(402, "subscription_required", "This feature needs an active subscription on the store owner's account");
    }
    res.locals["billing"] = access;
    next();
  };
}
