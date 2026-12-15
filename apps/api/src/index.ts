import { createPrismaClient } from "@boxtopus/db";
import { createApp } from "./app.js";
import { loadEnv } from "./env.js";
import { DEFAULT_LIMITS } from "./http/limits.js";
import { createLogger } from "./logger.js";
import { buildAuthConfig } from "./modules/auth/config.js";
import { createStripeGateway } from "./modules/billing/stripe-api.js";
import { parseEncryptionKey } from "./modules/woo/crypto.js";
import { startWooScheduler } from "./modules/woo/scheduler.js";

const SHUTDOWN_GRACE_MS = 10_000;

function main(): void {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);

  // ONE database client per process. This API is the only process that holds DATABASE_URL.
  const db = createPrismaClient(env.DATABASE_URL, { max: env.DB_POOL_MAX });

  let shuttingDown = false;
  const app = createApp({
    db,
    config: buildAuthConfig({ nodeEnv: env.NODE_ENV, jwtSecret: env.JWT_SECRET }),
    logger,
    allowedOrigins: env.ALLOWED_ORIGINS,
    trustProxyHops: env.TRUST_PROXY_HOPS,
    limits: DEFAULT_LIMITS,
    secretsKey: parseEncryptionKey(env.SECRETS_ENCRYPTION_KEY),
    wooAllowPrivateHosts: env.NODE_ENV !== "production",
    ...(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.STRIPE_PRICE_ID
      ? {
          billing: {
            stripe: createStripeGateway({ secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET }),
            priceId: env.STRIPE_PRICE_ID,
            returnBaseUrl: env.APP_BASE_URL ?? env.ALLOWED_ORIGINS[0] ?? "http://localhost:3000",
          },
        }
      : {}),
    checkDb: async () => {
      await db.$queryRaw`SELECT 1`;
    },
    isShuttingDown: () => shuttingDown,
  });

  // Background catch-up with connected WooCommerce shops (webhooks alone can miss updates). 0 turns it off.
  const stopScheduler =
    env.WOO_SYNC_INTERVAL_MINUTES > 0
      ? startWooScheduler(
          { db, secretsKey: parseEncryptionKey(env.SECRETS_ENCRYPTION_KEY), allowPrivateHosts: env.NODE_ENV !== "production" },
          logger,
          env.WOO_SYNC_INTERVAL_MINUTES * 60_000,
        )
      : () => undefined;

  // Express 5: listen errors (for example EADDRINUSE) arrive in the callback instead of being thrown.
  const server = app.listen(env.API_PORT, (error?: Error) => {
    if (error) {
      logger.fatal({ err: error }, "failed to start");
      process.exit(1);
    }
    logger.info({ port: env.API_PORT, env: env.NODE_ENV }, "API listening");
  });

  function shutdown(signal: string): void {
    if (shuttingDown) return;
    stopScheduler();
    shuttingDown = true; // readiness flips to 503 so the host stops routing new traffic here
    logger.info({ signal }, "draining");

    // Hard stop so a stuck connection can never block a deploy forever.
    setTimeout(() => {
      logger.error("shutdown timed out; forcing exit");
      process.exit(1);
    }, SHUTDOWN_GRACE_MS).unref();

    // Order matters: stop accepting requests first, THEN close the database.
    server.close(() => {
      db.$disconnect()
        .then(() => {
          logger.info("shutdown complete");
          process.exit(0);
        })
        .catch((err: unknown) => {
          logger.error({ err }, "error while disconnecting the database");
          process.exit(1);
        });
    });
    server.closeIdleConnections(); // keep-alive sockets would otherwise stall server.close()
  }

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
