import { demoOnly } from "./modules/auth/demo.js";
import express, { type Express } from "express";
import helmet from "helmet";
import type { Db } from "@boxtopus/db";
import type { Logger } from "pino";
import type { AuthConfig } from "./modules/auth/config.js";
import { errorHandler, notFoundHandler } from "./http/error-handler.js";
import type { Limits } from "./http/limits.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { createLimiters } from "./http/rate-limit.js";
import { requestLogging } from "./http/request-logging.js";
import { corsMiddleware, originCheck } from "./http/security.js";
import { aiRouter, type AiDeps } from "./modules/ai/ai.routes.js";
import { billingRouter } from "./modules/billing/billing.routes.js";
import { billingStatusRouter } from "./modules/billing/status.routes.js";
import type { BillingDeps } from "./modules/billing/stripe-api.js";
import { stripeWebhookRouter } from "./modules/billing/webhook.routes.js";
import { healthRouter, type HealthDeps } from "./modules/health/health.routes.js";
import { ordersRouter } from "./modules/orders/orders.routes.js";
import { storesRouter } from "./modules/stores/stores.routes.js";
import { wooConnectionRouter } from "./modules/woo/connection.routes.js";
import { dispatchNotifications } from "./modules/notifications/dispatch.js";
import type { Notifier } from "./modules/notifications/notifier.js";
import { wooSyncRouter } from "./modules/woo/sync.routes.js";
import { wooWebhookRouter } from "./modules/woo/webhook.routes.js";

/** Everything the app needs from the outside. Injected, so tests can pass fakes and never call listen(). */
export interface AppDeps extends HealthDeps {
  db: Db;
  config: AuthConfig;
  logger: Logger;
  /** Exact origins (scheme + host + port) of the web app(s) allowed to call this API from a browser. */
  allowedOrigins: readonly string[];
  /** How many reverse proxies sit in front of the API (0 = none). Wrong values let clients spoof their IP. */
  trustProxyHops: number;
  limits: Limits;
  /** Decrypts the per-store Woo secrets (32 bytes). */
  secretsKey: Buffer;
  /** Let the Woo client call private addresses: development and tests only. Production must be false. */
  wooAllowPrivateHosts: boolean;
  /** Stripe billing. Omitted when STRIPE_* is not configured: the webhook and billing routes then do not exist. */
  billing?: BillingDeps;
  /** Sends customer emails. Omitted when none is configured: shipped notifications then stay queued. */
  notifier?: Notifier;
  /** The AI assistant. Omitted when AI_PROVIDER is not configured: its routes then do not exist. */
  ai?: AiDeps;
}

/**
 * Build the Express app. Exported WITHOUT calling listen() so Supertest can drive it in-process.
 *
 * Order matters (each line only protects what comes AFTER it):
 *   1. request logging: every request gets an id first, so every later failure can be traced
 *   2. security headers (helmet)
 *   3. health probes: from the platform, so exempt from CORS, the origin check and rate limits
 *   3b. webhook receivers: server-to-server, authenticated by signature over the RAW body (express.raw inside the
 *       router, so it must come before express.json), so no CORS, Origin check or cookie logic applies
 *   4. CORS (answers browser preflights), then the Origin check (CSRF defense for cookie sessions)
 *   5. the general rate limit
 *   6. express.json(), then the feature routers
 *   7. 404 handler, then the error handler (always last)
 */
export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  // The exact number of proxies in front of us. `true` would trust any X-Forwarded-For and let clients fake their IP.
  app.set("trust proxy", deps.trustProxyHops > 0 ? deps.trustProxyHops : false);
  const limiters = createLimiters(deps.limits);

  app.use(requestLogging(deps.logger));
  app.use(helmet());
  app.use(healthRouter(deps));
  if (deps.config.demo) app.use(demoOnly);
  const { notifier } = deps;
  const kick = notifier
    ? () => void dispatchNotifications(deps.db, notifier).catch((err: unknown) => deps.logger.error({ err }, "notification dispatch failed"))
    : undefined;
  app.use(wooWebhookRouter(deps.db, deps.secretsKey, limiters.webhooks, kick));
  if (deps.billing) app.use(stripeWebhookRouter(deps.db, deps.billing.stripe, limiters.webhooks));

  app.use(corsMiddleware(deps.allowedOrigins));
  app.use(originCheck(deps.allowedOrigins));
  app.use(limiters.general);

  app.use(express.json({ limit: "1mb" }));

  app.use(authRouter(deps.db, deps.config, limiters));
  app.use(storesRouter(deps.db, deps.config));
  app.use(ordersRouter(deps.db, deps.config));
  app.use(wooConnectionRouter(deps.db, deps.config, deps.secretsKey, deps.wooAllowPrivateHosts));
  app.use(wooSyncRouter(deps.db, deps.config, deps.secretsKey, deps.wooAllowPrivateHosts));
  app.use(billingStatusRouter(deps.db, deps.config));
  if (deps.billing) app.use(billingRouter(deps.db, deps.config, deps.billing));
  if (deps.ai) app.use(aiRouter(deps.db, deps.config, deps.ai));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
