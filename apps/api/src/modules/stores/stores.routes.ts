import { Router } from "express";
import { Role, type Db } from "@boxtopus/db";
import type { AuthConfig } from "../auth/config.js";
import { getTenant, getUser } from "../../http/locals.js";
import { requireAuth } from "../../http/require-auth.js";
import { requireStoreMember } from "../../http/require-store-member.js";

export function storesRouter(db: Db, config: AuthConfig): Router {
  const router = Router();
  const auth = requireAuth(db, config);

  // The stores the caller belongs to. The caller is identified by the session ONLY: any storeId in the
  // query string, body, or headers is never read.
  router.get("/stores", auth, async (_req, res) => {
    const memberships = await db.storeMember.findMany({
      where: { userId: getUser(res).id },
      select: { role: true, store: { select: { id: true, name: true } } },
      orderBy: { store: { name: "asc" } },
    });
    res.json({ stores: memberships.map((m) => ({ id: m.store.id, name: m.store.name, role: m.role })) });
  });

  router.get("/stores/:storeId", auth, requireStoreMember(db), (_req, res) => {
    const tenant = getTenant(res);
    res.json({
      store: { id: tenant.storeId, name: tenant.storeName, role: tenant.role, timezone: tenant.timezone, currency: tenant.currency },
    });
  });

  // OWNER only. The store comes from res.locals.tenant, never from the request.
  router.get("/stores/:storeId/members", auth, requireStoreMember(db, [Role.OWNER]), async (_req, res) => {
    const { storeId } = getTenant(res);
    const rows = await db.storeMember.findMany({
      where: { storeId },
      select: { role: true, user: { select: { id: true, email: true, name: true } } },
      orderBy: { createdAt: "asc" },
    });
    res.json({
      members: rows.map((m) => ({ userId: m.user.id, email: m.user.email, name: m.user.name, role: m.role })),
    });
  });

  return router;
}
