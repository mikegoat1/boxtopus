import type { Response } from "express";
import type { Role } from "@boxtopus/db";

/** Set by requireAuth. */
export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
}

/** Set by requireStoreMember. THE source of truth for "which store" in a handler: never the body, query, or a header. */
export interface Tenant {
  storeId: string;
  storeName: string;
  role: Role;
}

export function getUser(res: Response): SessionUser {
  const user = res.locals["user"] as SessionUser | undefined;
  if (!user) throw new Error("getUser() called on a route without requireAuth");
  return user;
}

export function getTenant(res: Response): Tenant {
  const tenant = res.locals["tenant"] as Tenant | undefined;
  if (!tenant) throw new Error("getTenant() called on a route without requireStoreMember");
  return tenant;
}
