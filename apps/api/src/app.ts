import express, { type Express } from "express";
import { errorHandler, notFoundHandler } from "./http/error-handler.js";
import { healthRouter, type HealthDeps } from "./modules/health/health.routes.js";

/** Everything the app needs from the outside. Injected, so tests can pass fakes and never call listen(). */
export type AppDeps = HealthDeps;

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

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
