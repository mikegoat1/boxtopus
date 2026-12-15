import type { Db } from "@boxtopus/db";
import { resolveRange } from "../orders/dates.js";
import type { DailyStats, ReplyContext } from "./prompts.js";

/** These do not count towards revenue. */
const NOT_REVENUE = new Set(["CANCELLED", "REFUNDED", "FAILED"]);

/**
 * Every function here takes `storeId` first and puts it in the query itself: what the model sees is limited by what
 * is loaded, so a tenant mistake here would be a data leak to the model vendor. The tests assert the prompts.
 */

/** Today's date (YYYY-MM-DD) in the store's own timezone. */
export function today(timezone: string): string {
  return Temporal.Now.plainDateISO(timezone).toString();
}

export async function loadDailyStats(db: Db, tenant: { storeId: string; storeName: string; timezone: string; currency: string }, date: string): Promise<DailyStats> {
  const range = resolveRange({ from: date, to: date }, tenant.timezone); // that whole local day
  const groups = await db.order.groupBy({
    by: ["status"],
    where: { storeId: tenant.storeId, placedAt: { ...(range.gte && { gte: range.gte }), ...(range.lt && { lt: range.lt }) } },
    _count: { _all: true },
    _sum: { totalCents: true },
  });
  const byStatus: Record<string, number> = {};
  let orderCount = 0;
  let revenueCents = 0;
  for (const g of groups) {
    byStatus[g.status] = g._count._all;
    orderCount += g._count._all;
    if (!NOT_REVENUE.has(g.status)) revenueCents += g._sum.totalCents ?? 0;
  }
  return { date, storeName: tenant.storeName, currency: tenant.currency, orderCount, revenueCents, byStatus };
}

/** The facts a reply needs about ONE order of this store, or null if it is not this store's (or does not exist). Never loads the email address. */
export async function loadReplyContext(db: Db, tenant: { storeId: string; storeName: string }, orderId: string, shopperMessage: string): Promise<ReplyContext | null> {
  const order = await db.order.findUnique({
    where: { storeId_id: { storeId: tenant.storeId, id: orderId } },
    select: {
      number: true,
      status: true,
      placedAt: true,
      shippedAt: true,
      totalCents: true,
      currency: true,
      billingName: true,
      items: { select: { name: true, quantity: true }, orderBy: { createdAt: "asc" }, take: 50 },
    },
  });
  if (!order) return null;
  return {
    storeName: tenant.storeName,
    orderNumber: order.number,
    status: order.status,
    placedAt: order.placedAt.toISOString(),
    shippedAt: order.shippedAt ? order.shippedAt.toISOString() : null,
    totalCents: order.totalCents,
    currency: order.currency,
    customerFirstName: order.billingName?.trim().split(/\s+/)[0] || null,
    items: order.items,
    shopperMessage,
  };
}
