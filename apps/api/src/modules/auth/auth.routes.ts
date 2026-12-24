import { Router } from "express";
import { checkDemoUser, DEMO_EMAIL } from "./demo.js";
import { DEV_USER_PASSWORD, type Db } from "@boxtopus/db";
import { HttpError } from "../../http/errors.js";
import type { Limiters } from "../../http/rate-limit.js";
import { getInput, validate } from "../../http/validate.js";
import { getUser } from "../../http/locals.js";
import { requireAuth } from "../../http/require-auth.js";
import type { AuthConfig } from "./config.js";
import { authenticate, revokeSessions } from "./auth.service.js";
import { LoginBody } from "./auth.schemas.js";
import { clearSessionCookie, readSessionCookie, setSessionCookie } from "./cookies.js";
import { signSession, verifySession } from "./token.js";

const loginSchemas = { body: LoginBody };

export function authRouter(db: Db, config: AuthConfig, limiters: Limiters): Router {
  const router = Router();

  if (config.demo) {
    router.post("/auth/demo", limiters.loginPerIp, async (_req, res) => {
      const user = await authenticate(db, DEMO_EMAIL, DEV_USER_PASSWORD);
      if (!user) throw new HttpError(503, "demo_unavailable", "Demo unavailable");
      await checkDemoUser(db, user);
      setSessionCookie(res, await signSession(config, { userId: user.id, tokenVersion: user.tokenVersion }), config);
      res.status(204).end();
    });
  }

  // Order: cheap per-IP cap first, then validate (so the email is normalized), then the per-IP+email cap.
  router.post("/auth/login", limiters.loginPerIp, validate(loginSchemas), limiters.loginPerEmail, async (_req, res) => {
    const { body } = getInput<typeof loginSchemas>(res);
    const user = await authenticate(db, body.email, body.password);
    if (!user) {
      // One message for every failure: wrong password, unknown email, account without a password.
      throw new HttpError(401, "invalid_credentials", "Invalid email or password");
    }
    setSessionCookie(res, await signSession(config, { userId: user.id, tokenVersion: user.tokenVersion }), config);
    res.json({ user: { id: user.id, email: user.email, name: user.name } });
  });

  router.post("/auth/logout", async (req, res) => {
    const token = readSessionCookie(req, config);
    const claims = token ? await verifySession(config, token) : null;
    if (claims && !config.demo) await revokeSessions(db, claims.userId, claims.tokenVersion);
    clearSessionCookie(res, config);
    res.status(204).end();
  });

  router.get("/auth/me", requireAuth(db, config), async (_req, res) => {
    const user = getUser(res);
    const memberships = await db.storeMember.findMany({
      where: { userId: user.id },
      select: { role: true, store: { select: { id: true, name: true } } },
      orderBy: { store: { name: "asc" } },
    });
    res.json({
      user,
      stores: memberships.map((m) => ({ id: m.store.id, name: m.store.name, role: m.role })),
    });
  });

  return router;
}
