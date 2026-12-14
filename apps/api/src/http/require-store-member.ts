import type { RequestHandler } from "express";
import type { Db, Role } from "@boxtopus/db";
import { z } from "zod";
import { forbidden, notFound } from "./errors.js";
import { getUser } from "./locals.js";

const ParamsSchema = z.object({ storeId: z.uuid() });

/**
 * Tenant gate for every `/stores/:storeId/...` route. Run it AFTER requireAuth.
 *
 *   - Not a member (or the store does not exist) -> 404, the SAME response for both, so a caller cannot
 *     probe which store ids exist.
 *   - Member, but the role is not allowed          -> 403 (they already know the store exists).
 *   - Otherwise it sets res.locals.tenant. Handlers read the store from THERE and nowhere else: never from
 *     the body, query string, or a header.
 *
 * The role is read from the database on every request, never from the token.
 */
export function requireStoreMember(db: Db, allowedRoles?: readonly Role[]): RequestHandler {
  return async (req, res, next) => {
    const { storeId } = ParamsSchema.parse(req.params); // malformed id -> ZodError -> 400
    const user = getUser(res);

    const membership = await db.storeMember.findUnique({
      where: { userId_storeId: { userId: user.id, storeId } },
      select: { role: true, store: { select: { name: true, timezone: true, currency: true } } },
    });
    if (!membership) throw notFound();
    if (allowedRoles && !allowedRoles.includes(membership.role)) throw forbidden();

    res.locals["tenant"] = {
      storeId,
      storeName: membership.store.name,
      timezone: membership.store.timezone,
      currency: membership.store.currency,
      role: membership.role,
    };
    next();
  };
}
