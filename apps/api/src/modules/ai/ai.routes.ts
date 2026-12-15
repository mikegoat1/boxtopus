import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { Db } from "@boxtopus/db";
import type { AuthConfig } from "../auth/config.js";
import { HttpError, notFound } from "../../http/errors.js";
import type { LimitRule } from "../../http/limits.js";
import { getTenant } from "../../http/locals.js";
import { requireAuth } from "../../http/require-auth.js";
import { requireStoreMember } from "../../http/require-store-member.js";
import { getInput, validate } from "../../http/validate.js";
import { requireSubscription } from "../billing/require-subscription.js";
import { parseBoundary } from "../orders/dates.js";
import { loadDailyStats, loadReplyContext, today } from "./data.js";
import { buildDailySummaryPrompt, buildDraftReplyPrompt } from "./prompts.js";
import { type AIProvider } from "./provider.js";

export interface AiDeps {
  provider: AIProvider;
  /** Model calls per store. Defaults to 20 per minute. */
  limit?: LimitRule;
}

const MAX_OUTPUT_CHARS = 4_000;
const SUMMARY_TOKENS = 400;
const REPLY_TOKENS = 600;

const dayOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => parseBoundary(v)?.kind === "day", "must be a real date, YYYY-MM-DD");
const emptyBodyOk = <S extends z.ZodType>(schema: S) => z.preprocess((v) => v ?? {}, schema);

const summarySchemas = { body: emptyBodyOk(z.object({ date: dayOnly.optional() })) };
const replySchemas = {
  body: z.object({ orderId: z.uuid(), message: z.string().trim().min(1).max(4_000) }),
};

/**
 * AI assistant routes. Everything here is: signed in, a member of the store in the URL, and the store OWNER has a
 * subscription. The store always comes from res.locals.tenant (never the body, and never a model "function call"), so a
 * prompt can only ever be built from this one store's data. Replies are DRAFTS for staff to read, edit and send themselves:
 * there is deliberately no send route.
 */
export function aiRouter(db: Db, config: AuthConfig, ai: AiDeps): Router {
  const router = Router();
  const rule = ai.limit ?? { windowMs: 60_000, limit: 20 };
  // After membership and the subscription check, so strangers and locked-out stores cannot use up anyone's budget.
  const perStore = rateLimit({
    windowMs: rule.windowMs,
    limit: rule.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => `ai:${String(req.params["storeId"] ?? "")}`,
    handler: (_req, _res, next) => next(new HttpError(429, "rate_limited", "Too many AI requests for this store. Try again in a minute.")),
  });
  router.use("/stores/:storeId/ai", requireAuth(db, config), requireStoreMember(db), requireSubscription(db), perStore);

  async function ask(req: { log: { error: (o: object, m: string) => void } }, system: string, user: string, maxTokens: number): Promise<string> {
    try {
      const text = (await ai.provider.complete({ system, user, maxTokens })).trim();
      if (!text) throw new Error("empty answer");
      return text.slice(0, MAX_OUTPUT_CHARS);
    } catch (err) {
      req.log.error({ err: err instanceof Error ? err.message : "unknown" }, "ai provider failed");
      throw new HttpError(502, "ai_unavailable", "The assistant is unavailable right now. Try again in a moment.");
    }
  }

  router.post("/stores/:storeId/ai/daily-summary", validate(summarySchemas), async (req, res) => {
    const tenant = getTenant(res);
    const { body } = getInput<typeof summarySchemas>(res);
    const date = body.date ?? today(tenant.timezone);
    const stats = await loadDailyStats(db, tenant, date);
    const { system, user } = buildDailySummaryPrompt(stats);
    const summary = await ask(req, system, user, SUMMARY_TOKENS);
    res.json({ date, summary, stats: { orderCount: stats.orderCount, revenueCents: stats.revenueCents, currency: stats.currency, byStatus: stats.byStatus } });
  });

  router.post("/stores/:storeId/ai/draft-reply", validate(replySchemas), async (req, res) => {
    const tenant = getTenant(res);
    const { body } = getInput<typeof replySchemas>(res);
    const context = await loadReplyContext(db, tenant, body.orderId, body.message);
    if (!context) throw notFound("Order not found");
    const { system, user } = buildDraftReplyPrompt(context);
    const draft = await ask(req, system, user, REPLY_TOKENS);
    res.json({ draft, orderNumber: context.orderNumber, requiresApproval: true });
  });

  return router;
}
