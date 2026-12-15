import type { Db } from "@boxtopus/db";
import { loadOwnerAccess } from "../billing/require-subscription.js";
import { NotifierError, type Notifier } from "./notifier.js";
import { shippedEmail } from "./templates.js";

export interface DispatchOptions {
  /** How long a claim is respected. A dispatcher that died mid-send is taken over after this. Default 5 minutes. */
  leaseMs?: number;
  /** Give up on a row after this many failed sends. Default 5. */
  maxAttempts?: number;
  /** Most rows handled in one call, so one pass cannot run unbounded. Default 50. */
  batch?: number;
}

export interface DispatchResult {
  sent: number;
  skipped: number;
  failed: number;
}

/**
 * Send what the outbox holds. Safe to run from several processes at once and to run again after a crash:
 *  - a row is CLAIMED with one atomic UPDATE ... FOR UPDATE SKIP LOCKED, so two dispatchers never hold the same row;
 *  - the provider call carries the key "shipped/<orderId>", so the rare resend (crash after sending, before recording)
 *    is deduplicated by the provider for 24 hours;
 *  - a failed send puts the row back to PENDING for the NEXT pass, up to maxAttempts.
 * Conditions are re-checked at send time (still shipped, still subscribed, has an address) because they can change
 * between enqueue and send.
 */
export async function dispatchNotifications(db: Db, notifier: Notifier, options: DispatchOptions = {}): Promise<DispatchResult> {
  const leaseSeconds = (options.leaseMs ?? 5 * 60_000) / 1000;
  const maxAttempts = options.maxAttempts ?? 5;
  const batch = options.batch ?? 50;
  const result: DispatchResult = { sent: 0, skipped: 0, failed: 0 };
  // Taken from the database clock, like every claim time. A row that failed during THIS pass carries a claim time at or
  // after it and is left for the next pass, so an outage is retried once per pass, not in a tight loop.
  const [{ passStart }] = await db.$queryRaw<[{ passStart: Date }]>`SELECT now() AS "passStart"`;

  for (let handled = 0; handled < batch; handled++) {
    const claimed = await db.$queryRaw<{ id: string; attempts: number }[]>`
      UPDATE notifications SET status = 'SENDING', claimed_at = now(), attempts = attempts + 1, updated_at = now()
      WHERE id = (
        SELECT id FROM notifications
        WHERE kind = 'ORDER_SHIPPED'
          AND ((status = 'PENDING' AND (claimed_at IS NULL OR claimed_at < ${passStart}))
            OR (status = 'SENDING' AND claimed_at < now() - make_interval(secs => ${leaseSeconds})))
        ORDER BY created_at
        FOR UPDATE SKIP LOCKED
        LIMIT 1)
      RETURNING id, attempts`;
    const row = claimed[0];
    if (!row) break;
    const outcome = await deliver(db, notifier, row.id, row.attempts, maxAttempts);
    result[outcome] += 1;
  }
  return result;
}

async function skip(db: Db, id: string, reason: string, lastError: string | null = null): Promise<"skipped"> {
  await db.notification.update({ where: { id }, data: { status: "SKIPPED", skipReason: reason, lastError, claimedAt: null } });
  return "skipped";
}

async function deliver(db: Db, notifier: Notifier, id: string, attempts: number, maxAttempts: number): Promise<keyof DispatchResult> {
  // A row that keeps being claimed but never finishes (a crash loop) must not retry forever either.
  if (attempts > maxAttempts) return skip(db, id, "send_failed", "gave up after repeated attempts");

  const row = await db.notification.findUniqueOrThrow({
    where: { id },
    select: {
      orderId: true,
      storeId: true,
      order: { select: { status: true, number: true, billingEmail: true, billingName: true, store: { select: { name: true } } } },
    },
  });
  const { order } = row;
  if (order.status !== "SHIPPED") return skip(db, id, "no_longer_shipped");
  if (!(await loadOwnerAccess(db, row.storeId)).access.hasAccess) return skip(db, id, "no_subscription");
  if (!order.billingEmail) return skip(db, id, "no_recipient");

  const mail = shippedEmail({ storeName: order.store.name, orderNumber: order.number, customerName: order.billingName });
  try {
    await notifier.send({ to: order.billingEmail, ...mail, idempotencyKey: `shipped/${row.orderId}` });
  } catch (error) {
    // Only an adapter's own, address-free message is kept. Anything else (a library error can echo the recipient) becomes generic.
    const lastError = error instanceof NotifierError ? error.message : "send failed";
    if (attempts >= maxAttempts) return skip(db, id, "send_failed", lastError).then(() => "failed" as const);
    // claimedAt stays set: it marks "tried at", which keeps this pass from picking the row up again.
    await db.notification.update({ where: { id }, data: { status: "PENDING", lastError } });
    return "failed";
  }

  const now = new Date();
  await db.$transaction([
    db.notification.update({ where: { id }, data: { status: "SENT", sentAt: now, lastError: null, claimedAt: null } }),
    db.order.update({ where: { id: row.orderId }, data: { shippingNotifiedAt: now } }),
  ]);
  return "sent";
}
