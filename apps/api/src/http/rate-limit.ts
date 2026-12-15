import type { RequestHandler } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { HttpError } from "./errors.js";
import type { LimitRule, Limits } from "./limits.js";
import { getInput } from "./validate.js";

export interface Limiters {
  general: RequestHandler;
  loginPerIp: RequestHandler;
  /** Needs the validated body, so mount it AFTER validate() on the login route. */
  loginPerEmail: RequestHandler;
  /** Mount on a route with a :storeId param. */
  webhooks: RequestHandler;
}

function build(rule: LimitRule, extra: Partial<Parameters<typeof rateLimit>[0]> = {}): RequestHandler {
  return rateLimit({
    windowMs: rule.windowMs,
    limit: rule.limit,
    standardHeaders: "draft-8", // RateLimit headers, plus Retry-After when blocked
    legacyHeaders: false,
    // Route the 429 through the central error handler so it has the same shape as every other error.
    handler: (_req, _res, next) => next(new HttpError(429, "rate_limited", "Too many requests. Try again later.")),
    ...extra,
  });
}

/**
 * In-memory counters: correct for ONE API process. With several instances each keeps its own count,
 * so the effective limit multiplies; move to a shared store (for example Redis) when we scale out (Step 9).
 * Create the limiters ONCE per app, never inside a request handler.
 */
export function createLimiters(limits: Limits): Limiters {
  return {
    general: build(limits.general),
    loginPerIp: build(limits.loginPerIp),
    // Per IP + store, so one noisy store cannot use up another store's budget.
    webhooks: build(limits.webhooks, {
      keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? "", 56)}|${String(req.params["storeId"] ?? "")}`,
    }),
    loginPerEmail: build(limits.loginPerEmail, {
      // Only FAILED attempts count, so a legitimate user logging in repeatedly is never locked out.
      skipSuccessfulRequests: true,
      // IP + email, so an attacker burns only THEIR OWN budget for an email and cannot lock the real owner out
      // from a different IP. ipKeyGenerator folds an IPv6 address to its /56, so one user cannot dodge the
      // limit by rotating addresses inside a single allocation.
      keyGenerator: (req, res) => {
        const { body } = getInput<{ body: typeof import("../modules/auth/auth.schemas.js").LoginBody }>(res);
        return `${ipKeyGenerator(req.ip ?? "", 56)}|${body.email}`;
      },
    }),
  };
}
