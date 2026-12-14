import type { CookieOptions, Request, Response } from "express";
import { parseCookie } from "cookie";
import type { AuthConfig } from "./config.js";

/** Flags shared by set and clear. A cookie can only be cleared with the same path/secure/sameSite it was set with. */
function baseOptions(config: AuthConfig): CookieOptions {
  return {
    httpOnly: true, // JavaScript in the page can never read the session token
    secure: config.secureCookies,
    sameSite: "lax", // not sent on cross-site POSTs; still sent when following a link to the app
    path: "/", // required by the __Host- prefix
  };
}

export function readSessionCookie(req: Request, config: AuthConfig): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  const value = parseCookie(header)[config.cookieName];
  return value || undefined;
}

export function setSessionCookie(res: Response, token: string, config: AuthConfig): void {
  // Express takes maxAge in MILLISECONDS and emits Max-Age in seconds.
  res.cookie(config.cookieName, token, { ...baseOptions(config), maxAge: config.sessionSeconds * 1000 });
}

export function clearSessionCookie(res: Response, config: AuthConfig): void {
  // No maxAge/expires here: Express sets its own past expiry.
  res.clearCookie(config.cookieName, baseOptions(config));
}
