import type { Db } from "@boxtopus/db";
import { loadOwnerAccess } from "../billing/require-subscription.js";

/** A shipment older than this when we first hear of it is stale news (an outage catch-up), not worth an email. */
export const MAX_SHIPMENT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** The part of a transaction this needs; both the real client and a transaction handle satisfy it. */
type EnqueueDb = Pick<Db, "notification" | "store">;

export interface ShippedTransition {
  storeId: string;
  orderId: string;
  /** false when the order was already SHIPPED the first time we saw it (a backfill): never email those. */
  observedTransition: boolean;
  /** When Woo says the order last changed, i.e. roughly when it shipped. */
  shippedAt: Date;
  billingEmail: string | null;
  now?: Date;
}

/**
 * Record the decision about a shipped notification, in the SAME transaction as the order write. The row is the
 * outbox entry the dispatcher works from, and the unique (order, kind) key means an order is only ever notified once
 * however many events arrive. Every "no" is decided and recorded HERE, so subscribing later never replays old shipments.
 * It decides; it never sends.
 */
export async function enqueueShipped(db: EnqueueDb, t: ShippedTransition): Promise<void> {
  const now = t.now ?? new Date();
  let skipReason: string | null = null;
  if (!t.observedTransition) skipReason = "already_shipped";
  else if (now.getTime() - t.shippedAt.getTime() > MAX_SHIPMENT_AGE_MS) skipReason = "too_old";
  else if (!(await loadOwnerAccess(db, t.storeId)).access.hasAccess) skipReason = "no_subscription";
  else if (!t.billingEmail) skipReason = "no_recipient";

  await db.notification.createMany({
    data: [{ storeId: t.storeId, orderId: t.orderId, kind: "ORDER_SHIPPED", status: skipReason ? "SKIPPED" : "PENDING", skipReason }],
    skipDuplicates: true,
  });
}
