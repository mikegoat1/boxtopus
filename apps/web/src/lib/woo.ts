import "server-only";
import { z } from "zod";
import { apiGet } from "./api";

const WooStatusSchema = z.object({
  siteUrl: z.string().nullable(),
  webhookPath: z.string(),
  webhook: z.object({ configured: z.boolean(), lastReceivedAt: z.string().nullable() }),
  rest: z.object({ configured: z.boolean() }),
  lastSyncedAt: z.string().nullable(),
  failedEvents: z.number().int(),
});
export type WooStatus = z.infer<typeof WooStatusSchema>;

/** The store's WooCommerce connection status (never any secrets: the API does not return them). */
export function getWooStatus(storeId: string) {
  return apiGet(`/stores/${encodeURIComponent(storeId)}/woo`, WooStatusSchema);
}
