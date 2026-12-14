import { createPrismaClient } from "@boxtopus/db";
import { createApp } from "./app.js";
import { loadEnv } from "./env.js";
import { buildAuthConfig } from "./modules/auth/config.js";

const SHUTDOWN_GRACE_MS = 10_000;

function main(): void {
  const env = loadEnv();

  // ONE database client per process. This API is the only process that holds DATABASE_URL.
  const db = createPrismaClient(env.DATABASE_URL, { max: env.DB_POOL_MAX });

  let shuttingDown = false;
  const app = createApp({
    db,
    config: buildAuthConfig({ nodeEnv: env.NODE_ENV, jwtSecret: env.JWT_SECRET }),
    checkDb: async () => {
      await db.$queryRaw`SELECT 1`;
    },
    isShuttingDown: () => shuttingDown,
  });

  // Express 5: listen errors (for example EADDRINUSE) arrive in the callback instead of being thrown.
  const server = app.listen(env.API_PORT, (error?: Error) => {
    if (error) {
      console.error("Failed to start:", error.message);
      process.exit(1);
    }
    console.log(`API listening on http://localhost:${env.API_PORT} (${env.NODE_ENV})`);
  });

  function shutdown(signal: string): void {
    if (shuttingDown) return;
    shuttingDown = true; // readiness flips to 503 so the host stops routing new traffic here
    console.log(`${signal} received: draining`);

    // Hard stop so a stuck connection can never block a deploy forever.
    setTimeout(() => {
      console.error("Shutdown timed out; forcing exit");
      process.exit(1);
    }, SHUTDOWN_GRACE_MS).unref();

    // Order matters: stop accepting requests first, THEN close the database.
    server.close(() => {
      db.$disconnect()
        .then(() => {
          console.log("Shutdown complete");
          process.exit(0);
        })
        .catch((err: unknown) => {
          console.error("Error while disconnecting the database:", err);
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
