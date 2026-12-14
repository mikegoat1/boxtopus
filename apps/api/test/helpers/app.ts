import type { Express } from "express";
import { createPrismaClient } from "@boxtopus/db";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { createApp } from "../../src/app.js";
import { buildAuthConfig, type AuthConfig, type NodeEnv } from "../../src/modules/auth/config.js";
import { TEST_JWT_SECRET } from "../test-env.js";
import { assertTestDatabase, truncateAll, type TestDb } from "./db.js";

export interface TestContext {
  readonly app: Express;
  readonly db: TestDb;
  readonly config: AuthConfig;
}

/**
 * Call once inside a describe(). Opens a real database connection to the TEST database, builds the real
 * app (no listen(), Supertest drives it in-process), and empties every table before each test.
 * `nodeEnv: "production"` builds the app with production cookie settings (__Host- prefix, Secure).
 */
export function useTestApp(options: { nodeEnv?: NodeEnv } = {}): TestContext {
  let db: TestDb | undefined;
  let app: Express | undefined;
  const config = buildAuthConfig({ nodeEnv: options.nodeEnv ?? "test", jwtSecret: TEST_JWT_SECRET });

  beforeAll(async () => {
    const url = process.env["DATABASE_URL"];
    if (!url) throw new Error("DATABASE_URL is not set for tests (see vitest.config.ts).");
    const client = createPrismaClient(url, { max: 5 });
    await assertTestDatabase(client);
    db = client;
    app = createApp({
      db: client,
      config,
      checkDb: async () => {
        await client.$queryRaw`SELECT 1`;
      },
      isShuttingDown: () => false,
    });
  });

  beforeEach(async () => {
    if (db) await truncateAll(db);
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  return {
    config,
    get app() {
      if (!app) throw new Error("test app is not ready (use it inside a test, not at describe time)");
      return app;
    },
    get db() {
      if (!db) throw new Error("test db is not ready (use it inside a test, not at describe time)");
      return db;
    },
  };
}
