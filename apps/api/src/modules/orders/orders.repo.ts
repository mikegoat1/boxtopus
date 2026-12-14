import type { Db, OrderStatus, Prisma } from "@boxtopus/db";
import type { DateRange } from "./dates.js";
import type { Position } from "./cursor.js";

/**
 * The ONLY place orders are queried. Every function takes `storeId` as its first argument and puts it in
 * the WHERE clause itself, so a caller cannot forget the tenant filter.
 */
export interface OrderFilters {
  q?: string | undefined;
  statuses: readonly OrderStatus[];
  range: DateRange;
}

/** Everything the list and the CSV export need. The routes pick from it. */
const ROW_SELECT = {
  id: true,
  number: true,
  status: true,
  placedAt: true,
  shippedAt: true,
  billingName: true,
  billingEmail: true,
  currency: true,
  subtotalCents: true,
  discountCents: true,
  shippingCents: true,
  taxCents: true,
  totalCents: true,
} satisfies Prisma.OrderSelect;

export type OrderRow = Prisma.OrderGetPayload<{ select: typeof ROW_SELECT }>;

/** Make `%`, `_` and `\` in the search box mean themselves instead of acting as LIKE wildcards. */
function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function whereFor(storeId: string, filters: OrderFilters, after?: Position): Prisma.OrderWhereInput {
  const and: Prisma.OrderWhereInput[] = [];

  if (filters.statuses.length > 0) and.push({ status: { in: [...filters.statuses] } });

  if (filters.range.gte || filters.range.lt) {
    and.push({ placedAt: { ...(filters.range.gte && { gte: filters.range.gte }), ...(filters.range.lt && { lt: filters.range.lt }) } });
  }

  if (filters.q) {
    const term = escapeLike(filters.q);
    and.push({
      OR: [
        { number: { startsWith: term } }, // prefix: how people look orders up by number
        { billingName: { contains: term, mode: "insensitive" } },
        { billingEmail: { contains: term, mode: "insensitive" } },
      ],
    });
  }

  if (after) {
    // Keyset: strictly AFTER (placed_at, id) in the (placed_at DESC, id DESC) order. The id tie-break is what
    // keeps orders that share a timestamp from being skipped or repeated across pages.
    //
    // The leading `placedAt <= cursor` is logically redundant but it matters: Postgres can only use an OR as a
    // filter, so without it the scan starts at the newest order and discards every row before the cursor (cost grows
    // with page depth: 10,118 buffers at page 200). With it, the bound becomes an index condition and the scan
    // seeks straight to the cursor (55 buffers, the same at any depth). See docs/performance.md.
    and.push({
      placedAt: { lte: after.placedAt },
      OR: [{ placedAt: { lt: after.placedAt } }, { placedAt: after.placedAt, id: { lt: after.id } }],
    });
  }

  return { storeId, ...(and.length > 0 && { AND: and }) };
}

export interface OrderPage {
  rows: OrderRow[];
  /** Position to continue from, or null on the last page. */
  next: Position | null;
}

export async function listOrders(
  db: Db,
  storeId: string,
  filters: OrderFilters,
  page: { after?: Position | undefined; limit: number },
): Promise<OrderPage> {
  const found = await db.order.findMany({
    where: whereFor(storeId, filters, page.after),
    orderBy: [{ placedAt: "desc" }, { id: "desc" }],
    take: page.limit + 1, // one extra row tells us whether another page exists
    select: ROW_SELECT,
  });

  const rows = found.slice(0, page.limit);
  const last = rows[rows.length - 1];
  const hasMore = found.length > page.limit;
  return { rows, next: hasMore && last ? { placedAt: last.placedAt, id: last.id } : null };
}

/** One order with its items, or null. The compound key (storeId, id) makes another store's order simply not found. */
export function getOrder(db: Db, storeId: string, orderId: string) {
  return db.order.findUnique({
    where: { storeId_id: { storeId, id: orderId } },
    select: {
      ...ROW_SELECT,
      externalStatus: true,
      shippingAddress: true,
      items: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, sku: true, name: true, quantity: true, unitPriceCents: true, totalCents: true },
      },
    },
  });
}
