import type { Express } from "express";
import { createPrismaClient } from "@boxtopus/db";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { createApp } from "../../src/app.js";
import { createLogger } from "../../src/logger.js";
import type { LimitRule, Limits } from "../../src/http/limits.js";
import { buildAuthConfig, type AuthConfig, type NodeEnv } from "../../src/modules/auth/config.js";
import type { AiDeps } from "../../src/modules/ai/ai.routes.js";
import type { Notifier } from "../../src/modules/notifications/notifier.js";
import type { BillingDeps } from "../../src/modules/billing/stripe-api.js";
import { TEST_JWT_SECRET, TEST_SECRETS_KEY } from "../test-env.js";
import { assertTestDatabase, truncateAll, type TestDb } from "./db.js";

export const TEST_ORIGIN = "http://localhost:3000";

/** Effectively unlimited, so ordinary tests (which log in many times from one IP) never trip a limiter. */
const RELAXED: LimitRule = { windowMs: 60_000, limit: 1_000_000 };

export interface TestAppOptions {
  demo?: boolean;
  nodeEnv?: NodeEnv;
  /** Override individual rate limits; anything not given is effectively unlimited. */
  limits?: { general?: LimitRule; loginPerIp?: LimitRule; loginPerEmail?: LimitRule; webhooks?: LimitRule };
  allowedOrigins?: readonly string[];
  trustProxyHops?: number;
  /** Let the Woo client call loopback/private addresses (the fake Woo server lives on 127.0.0.1). Default true; production is always false. */
  wooAllowPrivateHosts?: boolean;
  /** Turns on the Stripe webhook route. Omit to test the "billing not configured" case. */
  billing?: BillingDeps;
  /** Turns on the send-after-webhook kick-off. */
  notifier?: Notifier;
  /** Turns on the AI routes. */
  ai?: AiDeps;
  /** Collect every log line (as a JSON string) here. Without it, logging is silent. */
  logs?: string[];
}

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
export function useTestApp(options: TestAppOptions = {}): TestContext {
  let db: TestDb | undefined;
  let app: Express | undefined;
  const config = buildAuthConfig({ nodeEnv: options.nodeEnv ?? "test", jwtSecret: TEST_JWT_SECRET });
  if (options.demo) config.demo = true;
  const limits: Limits = {
    general: options.limits?.general ?? RELAXED,
    loginPerIp: options.limits?.loginPerIp ?? RELAXED,
    loginPerEmail: options.limits?.loginPerEmail ?? RELAXED,
    webhooks: options.limits?.webhooks ?? RELAXED,
  };
  const sink = options.logs;

  beforeAll(async () => {
    const url = process.env["DATABASE_URL"];
    if (!url) throw new Error("DATABASE_URL is not set for tests (see vitest.config.ts).");
    const client = createPrismaClient(url, { max: 5 });
    await assertTestDatabase(client);
    db = client;
  });

  beforeEach(async () => {
    if (!db) throw new Error("test db is not ready");
    const client = db;
    await truncateAll(client);
    // A NEW app per test: the rate limiters keep their counters in memory, and one test's failed logins must
    // never count against the next test (a fresh process has fresh counters).
    app = createApp({
      db: client,
      config,
      logger: sink ? createLogger("info", { write: (line: string) => void sink.push(line) }) : createLogger("silent"),
      allowedOrigins: options.allowedOrigins ?? [TEST_ORIGIN],
      trustProxyHops: options.trustProxyHops ?? 0,
      limits,
      secretsKey: TEST_SECRETS_KEY,
      wooAllowPrivateHosts: options.wooAllowPrivateHosts ?? true,
      ...(options.billing ? { billing: options.billing } : {}),
      ...(options.notifier ? { notifier: options.notifier } : {}),
      ...(options.ai ? { ai: options.ai } : {}),
      checkDb: async () => {
        await client.$queryRaw`SELECT 1`;
      },
      isShuttingDown: () => false,
    });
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
