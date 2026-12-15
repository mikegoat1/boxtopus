import { Router } from "express";
import { Role, type Db } from "@boxtopus/db";
import type { AuthConfig } from "../auth/config.js";
import { HttpError } from "../../http/errors.js";
import { getTenant } from "../../http/locals.js";
import { requireAuth } from "../../http/require-auth.js";
import { requireStoreMember } from "../../http/require-store-member.js";
import { WooApiError } from "./client.js";
import { reconcileStore } from "./reconcile.js";
import { replayStoreEvents } from "./replay.js";

/** OWNER-only manual triggers for the two recovery paths. Both are bounded, so a request stays short. */
export function wooSyncRouter(db: Db, config: AuthConfig, secretsKey: Buffer, allowPrivateHosts: boolean): Router {
  const router = Router();
  const owner = [requireAuth(db, config), requireStoreMember(db, [Role.OWNER])] as const;

  router.post("/stores/:storeId/woo/replay", ...owner, async (_req, res) => {
    res.json(await replayStoreEvents({ db }, getTenant(res).storeId));
  });

  router.post("/stores/:storeId/woo/reconcile", ...owner, async (_req, res) => {
    try {
      res.json(await reconcileStore({ db, secretsKey, allowPrivateHosts }, getTenant(res).storeId));
    } catch (error) {
      // WooApiError messages never contain credentials (see client.ts), so the reason is safe to show the owner.
      if (error instanceof WooApiError) throw new HttpError(502, "woo_unavailable", `Could not read orders from WooCommerce: ${error.message}`);
      throw error;
    }
  });

  return router;
}
