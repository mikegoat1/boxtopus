import { Role, type Db } from "@boxtopus/db";
import { Router } from "express";
import type { AuthConfig } from "../auth/config.js";
import { getTenant } from "../../http/locals.js";
import { requireAuth } from "../../http/require-auth.js";
import { requireStoreMember } from "../../http/require-store-member.js";
import { loadOwnerAccess } from "./require-subscription.js";

/**
 * What the web app needs to show: are paid features on for this store, is there a warning to display, and may THIS
 * person manage billing. Any member can read it (staff see why a feature is locked); only owners can act on it.
 */
export function billingStatusRouter(db: Db, config: AuthConfig): Router {
  const router = Router();
  const auth = requireAuth(db, config);

  router.get("/stores/:storeId/billing", auth, requireStoreMember(db), async (_req, res) => {
    const tenant = getTenant(res);
    const owner = await loadOwnerAccess(db, tenant.storeId);
    res.json({
      hasAccess: owner.access.hasAccess,
      warning: owner.access.warning,
      status: owner.status,
      currentPeriodEnd: owner.currentPeriodEnd,
      cancelsAt: owner.cancelsAt,
      canManage: tenant.role === Role.OWNER,
    });
  });

  return router;
}
