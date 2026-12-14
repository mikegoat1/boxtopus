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

export const ORDER_STATUSES = ["PENDING", "PROCESSING", "ON_HOLD", "SHIPPED", "COMPLETED", "CANCELLED", "REFUNDED", "FAILED"] as const;

export function getStore(storeId: string) {
  return apiGet(`/stores/${encodeURIComponent(storeId)}`, StoreSchema);
}

export function getOrdersPage(storeId: string, query: URLSearchParams) {
  const qs = query.toString();
  return apiGet(`/stores/${encodeURIComponent(storeId)}/orders${qs ? `?${qs}` : ""}`, OrdersSchema);
}
