import { z } from "zod";
import type { Db } from "@boxtopus/db";
import { hasAccess } from "./access.js";
import { parseStripeSubscription } from "./mapper.js";
import type { StripeGateway } from "./stripe-api.js";

/**
 * Apply one stored Stripe event. Same lost-event-safe shape as the Woo processor: lock the event row, do the work and
 * mark it PROCESSED in ONE transaction; on failure roll back and only then mark it FAILED (Stripe will redeliver).
 *
 * Stripe does not guarantee order, so the payload is only used to learn WHICH owner and subscription changed. The
 * state we store is always fetched from Stripe's API, and the fetch AND the write happen under a per-owner lock, so
 * two events for one owner can never write an older fetch after a newer one.
 */
export const HANDLED_TOPICS: ReadonlySet<string> = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "checkout.session.completed",
]);

export type StripeOutcome =
  | { outcome: "processed" | "already" | "busy" | "missing" }
  | { outcome: "skipped"; reason: string }
  | { outcome: "failed"; error: string };

type Tx = Parameters<Parameters<Db["$transaction"]>[0]>[0];

interface EventRow {
  id: string;
  status: string;
  topic: string;
  payload: unknown;
}

const Ref = z.union([z.string().min(1), z.object({ id: z.string().min(1) }).loose()]);
const idOf = (ref: z.infer<typeof Ref>): string => (typeof ref === "string" ? ref : ref.id);

const PayloadSchema = z.object({
  livemode: z.boolean(),
  data: z.object({
    object: z.object({ id: z.string().min(1), customer: Ref.nullish(), subscription: Ref.nullish() }).loose(),
  }),
});

/** A long fetch holds the transaction open, so the default 5 s is too tight. Stripe's own client times out at 10 s. */
const TX_OPTIONS = { timeout: 30_000, maxWait: 5_000 } as const;

export async function processStripeEvent(db: Db, stripe: StripeGateway, eventId: string): Promise<StripeOutcome> {
  try {
    return await db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<EventRow[]>`
        SELECT id, status, topic, payload FROM webhook_events WHERE id = ${eventId}::uuid FOR UPDATE NOWAIT`;
      const event = rows[0];
      if (!event) return { outcome: "missing" };
      if (event.status === "PROCESSED" || event.status === "SKIPPED") return { outcome: "already" };

      const skip = async (reason: string): Promise<StripeOutcome> => {
        await tx.webhookEvent.update({ where: { id: eventId }, data: { status: "SKIPPED", lastError: reason, processedAt: new Date() } });
        return { outcome: "skipped", reason };
      };

      if (!HANDLED_TOPICS.has(event.topic)) return skip(`${event.topic} is not applied`);
      const payload = PayloadSchema.parse(event.payload);
      if (payload.livemode !== stripe.livemode) return skip(`event is ${payload.livemode ? "live" : "test"} mode; this API is ${stripe.livemode ? "live" : "test"} mode`);

      const object = payload.data.object;
      const isSubscriptionEvent = event.topic.startsWith("customer.subscription.");
      const subscriptionId = isSubscriptionEvent ? object.id : object.subscription ? idOf(object.subscription) : null;
      if (!subscriptionId) return skip("no subscription on this event (not a subscription checkout)");
      if (!object.customer) return skip("no customer on this event");
      const customerId = idOf(object.customer);

      const owner = await tx.user.findUnique({ where: { stripeCustomerId: customerId }, select: { id: true } });
      if (!owner) return skip("unknown Stripe customer");

      // Serialize every Stripe event for this owner across the fetch AND the write. Taken after the NOWAIT event-row
      // lock, and released automatically at commit or rollback.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`stripe-owner:${owner.id}`}, 0))`;

      const fetched = parseStripeSubscription(await stripe.retrieveSubscription(subscriptionId));
      if (fetched.stripeCustomerId !== customerId) return skip("subscription belongs to a different customer than the event named");

      const existing = await tx.subscription.findUnique({ where: { userId: owner.id }, select: { stripeSubscriptionId: true, stripeStatus: true } });
      // One row per owner. A dead OLD subscription (say, replaced by a new plan) must not overwrite a live newer one.
      if (existing?.stripeSubscriptionId && existing.stripeSubscriptionId !== fetched.stripeSubscriptionId && hasAccess(existing.stripeStatus) && !hasAccess(fetched.stripeStatus)) {
        return skip("an older subscription ended; the owner has a newer active one");
      }

      await writeSubscription(tx, owner.id, fetched);
      await tx.webhookEvent.update({ where: { id: eventId }, data: { status: "PROCESSED", lastError: null, processedAt: new Date() } });
      return { outcome: "processed" };
    }, TX_OPTIONS);
  } catch (error) {
    if (isLockBusy(error)) return { outcome: "busy" };
    const message = describe(error);
    await db.webhookEvent.update({ where: { id: eventId }, data: { status: "FAILED", attempts: { increment: 1 }, lastError: message } });
    return { outcome: "failed", error: message };
  }
}

async function writeSubscription(tx: Tx, userId: string, s: ReturnType<typeof parseStripeSubscription>): Promise<void> {
  const fields = {
    stripeSubscriptionId: s.stripeSubscriptionId,
    stripePriceId: s.stripePriceId,
    stripeStatus: s.stripeStatus,
    currentPeriodEnd: s.currentPeriodEnd,
    cancelAtPeriodEnd: s.cancelAtPeriodEnd,
    cancelAt: s.cancelAt,
  };
  await tx.subscription.upsert({ where: { userId }, create: { userId, ...fields }, update: fields });
}

function isLockBusy(error: unknown): boolean {
  const text = `${String(error)} ${JSON.stringify((error as { meta?: unknown }).meta ?? "")}`;
  return text.includes("55P03") || text.includes("could not obtain lock");
}

/** A short, safe description for webhook_events.last_error: never echo query arguments or Stripe response bodies. */
function describe(error: unknown): string {
  const e = error as { code?: unknown; type?: unknown; message?: string; meta?: { driverAdapterError?: { cause?: { originalMessage?: string } } } };
  if (typeof e.code === "string" && e.meta) return `database error ${e.code}: ${e.meta.driverAdapterError?.cause?.originalMessage ?? "see logs"}`.slice(0, 500);
  if (error instanceof z.ZodError) return "unexpected event or subscription shape";
  return String(e.type ?? e.code ?? e.message ?? error).slice(0, 200);
}
