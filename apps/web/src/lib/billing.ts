import "server-only";
import { z } from "zod";
import { apiGet } from "./api";

const BillingStatusSchema = z.object({
  hasAccess: z.boolean(),
  warning: z.enum(["PAYMENT_FAILED", "CANCELLING"]).nullable(),
  status: z.string().nullable(),
  currentPeriodEnd: z.string().nullable(),
  cancelsAt: z.string().nullable(),
  canManage: z.boolean(),
});

/** Whether the store's OWNER has paid features on, any warning, and whether the caller may manage billing. */
export function getBillingStatus(storeId: string) {
  return apiGet(`/stores/${encodeURIComponent(storeId)}/billing`, BillingStatusSchema);
}
