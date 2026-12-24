import type { RequestHandler } from "express";
import type { Db } from "@boxtopus/db";
import { forbidden } from "../../http/errors.js";

export const DEMO_EMAIL = "staff.a@boxtopus.test";

// This instance is exclusively for the sample store. No management, bulk downloads or webhooks.
export const demoOnly: RequestHandler = (req, _res, next) => {
  const read = req.method === "GET" && (
    req.path === "/auth/me" || req.path === "/stores" ||
    /^\/stores\/[a-f0-9-]+(?:\/orders(?:\/[a-f0-9-]+)?)?$/i.test(req.path)
  );
  const session = req.method === "POST" && ["/auth/demo", "/auth/logout"].includes(req.path);
  if (read || session || req.method === "OPTIONS") return next();
  next(forbidden("This demo only supports browsing sample orders."));
};

export async function checkDemoUser(db: Db, user: { id: string; email: string }): Promise<void> {
  const rows = await db.storeMember.findMany({
    where: { userId: user.id },
    select: { role: true, store: { select: { name: true } } },
  });
  const membership = rows[0];
  if (user.email !== DEMO_EMAIL || rows.length !== 1 || membership?.role !== "STAFF" ||
      membership.store.name !== "Tidepool Tees") throw forbidden();
}
