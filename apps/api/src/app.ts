import express, { type Express } from "express";
import type { Db } from "@boxtopus/db";
import type { AuthConfig } from "./modules/auth/config.js";
import { errorHandler, notFoundHandler } from "./http/error-handler.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { healthRouter, type HealthDeps } from "./modules/health/health.routes.js";
import { storesRouter } from "./modules/stores/stores.routes.js";

/** Everything the app needs from the outside. Injected, so tests can pass fakes and never call listen(). */
export interface AppDeps extends HealthDeps {
  db: Db;
  config: AuthConfig;
}

/**
 * Build the Express app. Exported WITHOUT calling listen() so Supertest can drive it in Step 2+.
 *
 * Order matters:
 *   1. health probes (no body parsing needed)
 *   2. [Step 5] webhook routers with express.raw(), BEFORE express.json(): signatures cover the exact bytes
 *   3. express.json()
 *   4. feature routers
 *   5. 404 handler, then the error handler (always last)
 */
export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");

  app.use(healthRouter(deps));

  app.use(express.json({ limit: "1mb" }));

  app.use(authRouter(deps.db, deps.config));
  app.use(storesRouter(deps.db, deps.config));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
