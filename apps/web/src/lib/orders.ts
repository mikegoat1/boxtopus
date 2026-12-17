import "server-only";
import { z } from "zod";
import { apiGet } from "./api";

const StoreSchema = z.object({
  store: z.object({
    id: z.string(),
    name: z.string(),
    role: z.enum(["OWNER", "STAFF"]),
    timezone: z.string(),
    currency: z.string(),
  }),
});
export type StoreInfo = z.infer<typeof StoreSchema>["store"];

const OrdersSchema = z.object({
  orders: z.array(
    z.object({
      id: z.string(),
      number: z.string(),
      status: z.string(),
      placedAt: z.string(),
      customer: z.object({ name: z.string().nullable(), email: z.string().nullable() }),
      totalCents: z.number().int(),
      currency: z.string(),
    }),
  ),
  nextCursor: z.string().nullable(),
});
export type OrderRow = z.infer<typeof OrdersSchema>["orders"][number];
export type OrdersPage = z.infer<typeof OrdersSchema>;

const OrderDetailSchema = z.object({
  order: z.object({
    id: z.string(),
    number: z.string(),
    shippedAt: z.string().nullable(),
    currency: z.string(),
    subtotalCents: z.number().int(),
    discountCents: z.number().int(),
    shippingCents: z.number().int(),
    taxCents: z.number().int(),
    totalCents: z.number().int(),
    // Shop-supplied JSON: kept as unknown here and read defensively by formatAddress.
    shippingAddress: z.unknown(),
    items: z.array(
      z.object({
        id: z.string(),
        sku: z.string().nullable(),
        name: z.string(),
        quantity: z.number().int(),
        unitPriceCents: z.number().int(),
        totalCents: z.number().int(),
      }),
    ),
  }),
});
export type OrderDetail = z.infer<typeof OrderDetailSchema>["order"];

export const ORDER_STATUSES = ["PENDING", "PROCESSING", "ON_HOLD", "SHIPPED", "COMPLETED", "CANCELLED", "REFUNDED", "FAILED"] as const;

export function getStore(storeId: string) {
  return apiGet(`/stores/${encodeURIComponent(storeId)}`, StoreSchema);
}

export function getOrderDetail(storeId: string, orderId: string) {
  return apiGet(`/stores/${encodeURIComponent(storeId)}/orders/${encodeURIComponent(orderId)}`, OrderDetailSchema);
}

/** A short page keeps the list readable; the API's own default is 50. Set here, never read from the URL. */
export const ORDERS_PAGE_SIZE = 25;

export function getOrdersPage(storeId: string, query: URLSearchParams) {
  const paged = new URLSearchParams(query);
  paged.set("limit", String(ORDERS_PAGE_SIZE));
  const qs = paged.toString();
  return apiGet(`/stores/${encodeURIComponent(storeId)}/orders${qs ? `?${qs}` : ""}`, OrdersSchema);
}
