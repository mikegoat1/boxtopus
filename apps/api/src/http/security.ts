import type { RequestHandler } from "express";
import cors from "cors";
import { HttpError } from "./errors.js";

/**
 * CORS: only the web app's exact origins, with credentials. A foreign origin gets NO permission headers
 * (never a wildcard). In normal use the browser talks to the web app's own origin and Next forwards /api/*,
 * so CORS only matters if a browser calls this API directly.
 */
export function corsMiddleware(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return cors({
    origin: (origin, callback) => callback(null, origin !== undefined && allowed.has(origin)),
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    maxAge: 600,
  });
}

const STATE_CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * CSRF defense for cookie sessions, on top of SameSite=Lax (which is not enough on its own).
 * A browser ALWAYS sends Origin on a cross-origin POST/PUT/PATCH/DELETE, and a page cannot forge it.
 *   - Origin present: it must be one of ours ("null" is rejected too).
 *   - Origin absent but the browser says Sec-Fetch-Site: cross-site: rejected.
 *   - Otherwise it is not a browser cross-site request (curl, a mobile app, a webhook sender): allowed.
 * Reads are never blocked here; whether a page may READ a response is the CORS decision above.
 */
export function originCheck(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, _res, next) => {
    if (!STATE_CHANGING.has(req.method)) {
      next();
      return;
    }
    const origin = req.headers.origin;
    const crossSite = req.headers["sec-fetch-site"] === "cross-site";
    if ((origin !== undefined && !allowed.has(origin)) || (origin === undefined && crossSite)) {
      throw new HttpError(403, "origin_not_allowed", "Origin not allowed");
    }
    next();
  };
}
