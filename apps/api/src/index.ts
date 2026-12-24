import { createPrismaClient } from "@boxtopus/db";
import { createApp } from "./app.js";
import { loadEnv } from "./env.js";
import { DEFAULT_LIMITS } from "./http/limits.js";
import { createLogger } from "./logger.js";
import { buildAuthConfig } from "./modules/auth/config.js";
import { createStripeGateway } from "./modules/billing/stripe-api.js";
import { aiRouterDepsFromEnv } from "./modules/ai/config.js";
import { ConsoleNotifier, ResendNotifier, type Notifier } from "./modules/notifications/notifier.js";
import { startNotificationSweep } from "./modules/notifications/sweep.js";
import { parseEncryptionKey } from "./modules/woo/crypto.js";
import { startWooScheduler } from "./modules/woo/scheduler.js";

const SHUTDOWN_GRACE_MS = 10_000;
const NOTIFICATION_SWEEP_MS = 60_000;

function main(): void {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL, undefined, env.LOG_FORMAT);

  // ONE database client per process. This API is the only process that holds DATABASE_URL.
  const db = createPrismaClient(env.DATABASE_URL, { max: env.DB_POOL_MAX });

  // Shipped-order emails. Resend when configured. Development prints them. Production without Resend sends NOTHING and the
  // notifications stay queued (never marked sent), so adding the keys later delivers them instead of silently dropping mail.
  let notifier: Notifier | undefined;
  if (env.RESEND_API_KEY && env.NOTIFY_FROM) notifier = new ResendNotifier({ apiKey: env.RESEND_API_KEY, from: env.NOTIFY_FROM });
  else if (env.NODE_ENV !== "production") notifier = new ConsoleNotifier((line) => logger.info(line));
  else logger.warn("RESEND_API_KEY and NOTIFY_FROM are not set: customer emails are queued but not sent");

  let shuttingDown = false;
  const app = createApp({
    db,
    config: { ...buildAuthConfig({ nodeEnv: env.NODE_ENV, jwtSecret: env.JWT_SECRET }), demo: env.DEMO_LOGIN === "1" },
    logger,
    allowedOrigins: env.ALLOWED_ORIGINS,
    trustProxyHops: env.TRUST_PROXY_HOPS,
    limits: DEFAULT_LIMITS,
    secretsKey: parseEncryptionKey(env.SECRETS_ENCRYPTION_KEY),
    wooAllowPrivateHosts: env.NODE_ENV !== "production",
    ...(notifier ? { notifier } : {}),
    ...aiRouterDepsFromEnv(env),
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
    env.DEMO_LOGIN !== "1" && env.WOO_SYNC_INTERVAL_MINUTES > 0
      ? startWooScheduler(
          { db, secretsKey: parseEncryptionKey(env.SECRETS_ENCRYPTION_KEY), allowPrivateHosts: env.NODE_ENV !== "production" },
          logger,
          env.WOO_SYNC_INTERVAL_MINUTES * 60_000,
        )
      : () => undefined;

  // Retries failed sends and sends anything a webhook kick-off missed. Independent of the Woo job, so it runs even when that is off.
  const stopSweep = notifier && env.DEMO_LOGIN !== "1" ? startNotificationSweep(db, notifier, logger, NOTIFICATION_SWEEP_MS) : () => undefined;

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
    stopSweep();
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
