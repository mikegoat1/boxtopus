import { checkDemoUser } from "../modules/auth/demo.js";
import type { RequestHandler } from "express";
import type { Db } from "@boxtopus/db";
import type { AuthConfig } from "../modules/auth/config.js";
import { readSessionCookie } from "../modules/auth/cookies.js";
import { verifySession } from "../modules/auth/token.js";
import { unauthorized } from "./errors.js";

/**
 * Authenticate the request from its session cookie. Every failure is the SAME 401, so a caller learns
 * nothing about why (expired, forged, revoked, deleted user...).
 *
 * It loads the user from the database on every request (we need the row for the membership checks anyway)
 * and compares token_version, which is what makes logout and password changes revoke old tokens.
 */
export function requireAuth(db: Db, config: AuthConfig): RequestHandler {
  return async (req, res, next) => {
    const token = readSessionCookie(req, config);
    const claims = token ? await verifySession(config, token) : null;
    if (!claims) throw unauthorized();

    const user = await db.user.findUnique({
      where: { id: claims.userId },
      select: { id: true, email: true, name: true, tokenVersion: true },
    });
    if (!user || user.tokenVersion !== claims.tokenVersion) throw unauthorized();

    if (config.demo) await checkDemoUser(db, user);
    res.locals["user"] = { id: user.id, email: user.email, name: user.name };
    next();
  };
}
