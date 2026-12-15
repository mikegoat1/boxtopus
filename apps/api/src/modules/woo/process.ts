import { Prisma, type Db } from "@boxtopus/db";
import { enqueueShipped } from "../notifications/enqueue.js";
import { parseWooOrder, type MappedCustomer } from "./mapper.js";

/**
 * Apply one stored webhook event to our tables.
 *
 * The lost-event-safe flow: lock the event row, apply the change AND mark it PROCESSED in ONE transaction. If
 * anything fails the transaction rolls back (no half-applied order, no stuck "processing" claim), and only THEN a
 * separate statement marks the event FAILED so it can be replayed. A claim that is committed on its own would be
 * stranded forever by a crash between the claim and the finish; this design has no such window.
 */
/** Topic for orders pulled through the REST API, so they are never mistaken for a webhook arriving. */
export const SYNCED_TOPIC = "order.synced";

export type ProcessOutcome =
  | { outcome: "processed" | "already" | "busy" | "missing" }
  | { outcome: "skipped"; reason: string }
  | { outcome: "failed"; error: string };

type Tx = Parameters<Parameters<Db["$transaction"]>[0]>[0];

interface EventRow {
  id: string;
  status: string;
  store_id: string | null;
  topic: string;
  payload: unknown;
}

export async function processEvent(db: Db, eventId: string): Promise<ProcessOutcome> {
  try {
    return await db.$transaction(async (tx) => {
      // NOWAIT: if another worker holds this row, report "busy" instead of queueing behind it.
      const rows = await tx.$queryRaw<EventRow[]>`
        SELECT id, status, store_id, topic, payload FROM webhook_events WHERE id = ${eventId}::uuid FOR UPDATE NOWAIT`;
      const event = rows[0];
      if (!event) return { outcome: "missing" };
      if (event.status === "PROCESSED" || event.status === "SKIPPED") return { outcome: "already" };

      const skip = async (reason: string): Promise<ProcessOutcome> => {
        await tx.webhookEvent.update({ where: { id: eventId }, data: { status: "SKIPPED", lastError: reason, processedAt: new Date() } });
        return { outcome: "skipped", reason };
      };

      // "order.synced" is an order pulled by the reconcile job (see reconcile.ts): applied exactly like an update.
      if (event.topic !== "order.created" && event.topic !== "order.updated" && event.topic !== SYNCED_TOPIC) return skip(`${event.topic} is not applied`);
      if (!event.store_id) throw new Error("event has no store");

      const parsed = parseWooOrder(event.payload);
      if ("ignored" in parsed) return skip(parsed.ignored);

      // Serialize events for the SAME order. Without this, two events both pass the stale check below before either
      // commits, then the last writer wins and an older payload can overwrite a newer one. The transaction-level
      // advisory lock is released automatically at commit or rollback, and (always taken after the event-row lock,
      // which is NOWAIT) it cannot deadlock. A hash collision only adds waiting, never a wrong result.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`woo-order:${event.store_id}:${parsed.order.externalId}`}, 0))`;

      const existing = await tx.order.findUnique({
        where: { storeId_externalId: { storeId: event.store_id, externalId: parsed.order.externalId } },
        select: { externalUpdatedAt: true, status: true },
      });
      // >= not >: Woo timestamps have one-second resolution, so two genuine updates can share one.
      if (existing?.externalUpdatedAt && parsed.order.externalUpdatedAt < existing.externalUpdatedAt) return skip("stale: a newer version is already stored");

      const customerId = await syncCustomer(tx, event.store_id, parsed.customer);
      // A shipment is news only when WE SEE the order move to SHIPPED. An order that is already SHIPPED the first time
      // it appears (first sync, backfill) is history and never produces a customer email.
      const nowShipped = parsed.order.status === "SHIPPED";
      const becameShipped = nowShipped && existing?.status !== "SHIPPED";
      const orderId = await writeOrder(tx, event.store_id, customerId, parsed, nowShipped ? (becameShipped ? parsed.order.externalUpdatedAt : undefined) : null);
      if (becameShipped) {
        await enqueueShipped(tx, {
          storeId: event.store_id,
          orderId,
          observedTransition: existing !== null,
          shippedAt: parsed.order.externalUpdatedAt,
          billingEmail: parsed.order.billingEmail,
        });
      }

      await tx.webhookEvent.update({ where: { id: eventId }, data: { status: "PROCESSED", lastError: null, processedAt: new Date() } });
      return { outcome: "processed" };
    });
  } catch (error) {
    if (isLockBusy(error)) return { outcome: "busy" };
    const message = describe(error);
    await db.webhookEvent.update({ where: { id: eventId }, data: { status: "FAILED", attempts: { increment: 1 }, lastError: message } });
    return { outcome: "failed", error: message };
  }
}

/** `shippedAt`: a date when the order just became SHIPPED, null when it is not shipped, undefined to leave it as it is. */
async function writeOrder(
  tx: Tx,
  storeId: string,
  customerId: string | null,
  parsed: Exclude<ReturnType<typeof parseWooOrder>, { ignored: string }>,
  shippedAt: Date | null | undefined,
): Promise<string> {
  const o = parsed.order;
  const fields = {
    customerId,
    number: o.number,
    status: o.status,
    externalStatus: o.externalStatus,
    currency: o.currency,
    subtotalCents: o.subtotalCents,
    discountCents: o.discountCents,
    shippingCents: o.shippingCents,
    taxCents: o.taxCents,
    totalCents: o.totalCents,
    billingName: o.billingName,
    billingEmail: o.billingEmail,
    shippingAddress: (o.shippingAddress ?? Prisma.DbNull) as Prisma.InputJsonValue,
    placedAt: o.placedAt,
    externalUpdatedAt: o.externalUpdatedAt,
    shippedAt,
  };
  const order = await tx.order.upsert({
    where: { storeId_externalId: { storeId, externalId: o.externalId } },
    create: { storeId, externalId: o.externalId, ...fields },
    update: fields,
    select: { id: true },
  });

  // The payload is a full snapshot, so items missing from it were removed in Woo.
  await tx.orderItem.deleteMany({ where: { orderId: order.id, externalId: { notIn: parsed.items.map((i) => i.externalId) } } });
  for (const item of parsed.items) {
    const { externalId, ...rest } = item;
    await tx.orderItem.upsert({
      where: { orderId_externalId: { orderId: order.id, externalId } },
      create: { storeId, orderId: order.id, externalId, ...rest },
      update: rest,
    });
  }
  return order.id;
}

const CUSTOMER_SYNC_ATTEMPTS = 3;

/**
 * Race-safe customer sync. Two events for the same new customer can run at once; both see "not found" and both try
 * to create, and the loser gets a unique violation, which in Postgres aborts the surrounding transaction. There are
 * three such points (the create, the email-taken check then create, and the email change), so rather than patch
 * each, the WHOLE sync runs inside a nested transaction (a savepoint). A unique violation rolls back only that
 * savepoint, the outer transaction stays usable, and a retry re-reads and now finds the winner's committed row.
 * The matching rules are untouched and the database constraints stay the source of truth. Keep the isolation level at
 * READ COMMITTED: a higher level could hide the winner's row from the retry.
 */
async function syncCustomer(tx: Tx, storeId: string, c: MappedCustomer | null): Promise<string | null> {
  if (!c) return null;
  for (let attempt = 1; ; attempt++) {
    try {
      return await tx.$transaction((inner) => syncCustomerOnce(inner as Tx, storeId, c));
    } catch (error) {
      if ((error as { code?: unknown }).code !== "P2002" || attempt >= CUSTOMER_SYNC_ATTEMPTS) throw error;
    }
  }
}

/**
 * Match order: Woo customer id, then email. Never steal an email-matched record that belongs to a DIFFERENT Woo
 * customer, and never change a customer's email to one another customer holds (both would violate the unique key).
 */
async function syncCustomerOnce(tx: Tx, storeId: string, c: MappedCustomer): Promise<string> {

  let existing = c.externalId ? await tx.customer.findUnique({ where: { storeId_externalId: { storeId, externalId: c.externalId } } }) : null;
  if (!existing && c.email) {
    const byEmail = await tx.customer.findUnique({ where: { storeId_email: { storeId, email: c.email } } });
    const differentPerson = byEmail?.externalId && c.externalId && byEmail.externalId !== c.externalId;
    if (byEmail && !differentPerson) existing = byEmail;
  }

  if (!existing) {
    const emailTaken = c.email ? await tx.customer.findUnique({ where: { storeId_email: { storeId, email: c.email } }, select: { id: true } }) : null;
    const created = await tx.customer.create({
      data: { storeId, externalId: c.externalId, email: emailTaken ? null : c.email, firstName: c.firstName, lastName: c.lastName, phone: c.phone },
      select: { id: true },
    });
    return created.id;
  }

  let email = existing.email;
  if (c.email && c.email !== existing.email) {
    const holder = await tx.customer.findUnique({ where: { storeId_email: { storeId, email: c.email } }, select: { id: true } });
    if (!holder || holder.id === existing.id) email = c.email;
  }
  await tx.customer.update({
    where: { id: existing.id },
    data: {
      externalId: existing.externalId ?? c.externalId,
      email,
      firstName: c.firstName ?? existing.firstName,
      lastName: c.lastName ?? existing.lastName,
      phone: c.phone ?? existing.phone,
    },
  });
  return existing.id;
}

function isLockBusy(error: unknown): boolean {
  const text = `${String(error)} ${JSON.stringify((error as { meta?: unknown }).meta ?? "")}`;
  return text.includes("55P03") || text.includes("could not obtain lock");
}

/** A short, safe description for webhook_events.last_error. Prisma messages echo the query arguments (customer data), so use only the database's own message. */
function describe(error: unknown): string {
  const e = error as { code?: unknown; meta?: { driverAdapterError?: { cause?: { originalMessage?: string } } }; message?: string };
  if (typeof e.code === "string") {
    return `database error ${e.code}: ${e.meta?.driverAdapterError?.cause?.originalMessage ?? "see logs"}`.slice(0, 500);
  }
  return String(e.message ?? error).slice(0, 500);
}
