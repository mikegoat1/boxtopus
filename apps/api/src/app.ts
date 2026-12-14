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
import { healthRouter, type HealthDeps } from "./modules/health/health.routes.js";
import { ordersRouter } from "./modules/orders/orders.routes.js";
import { storesRouter } from "./modules/stores/stores.routes.js";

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
}

/**
 * Build the Express app. Exported WITHOUT calling listen() so Supertest can drive it in-process.
 *
 * Order matters (each line only protects what comes AFTER it):
 *   1. request logging: every request gets an id first, so every later failure can be traced
 *   2. security headers (helmet)
 *   3. health probes: from the platform, so exempt from CORS, the origin check and rate limits
 *   4. CORS (answers browser preflights), then the Origin check (CSRF defense for cookie sessions)
 *   5. the general rate limit
 *   6. [Step 5] webhook routers with express.raw(), BEFORE express.json(): signatures cover the exact bytes
 *   7. express.json(), then the feature routers
 *   8. 404 handler, then the error handler (always last)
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

  app.use(corsMiddleware(deps.allowedOrigins));
  app.use(originCheck(deps.allowedOrigins));
  app.use(limiters.general);

  app.use(express.json({ limit: "1mb" }));

  app.use(authRouter(deps.db, deps.config, limiters));
  app.use(storesRouter(deps.db, deps.config));
  app.use(ordersRouter(deps.db, deps.config));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
