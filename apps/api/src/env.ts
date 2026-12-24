import { z } from "zod";
import { parseEncryptionKey } from "./modules/woo/crypto.js";

/**
 * Environment validated ONCE at boot. A bad config should crash at startup, not on the first request.
 * Zod 4: a `z.coerce.*` field with a missing key throws, so every default is spelled out with `.default()`.
 */
const DEV_ORIGINS = ["http://localhost:3000"];
const PLACEHOLDER_SECRET_PREFIX = "local-dev-only"; // the value committed in .env.example

const EnvSchema = z
  .object({
    DEMO_LOGIN: z.enum(["0", "1"]).default("0"),
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    DATABASE_URL: z.url(),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    // Signs session tokens. Neither jose nor jsonwebtoken rejects a short HS256 secret, so WE enforce the
    // length: at least 32 bytes (HS256 uses a 256-bit key). Generate one with: openssl rand -base64 48
    JWT_SECRET: z
      .string()
      .refine((s) => Buffer.byteLength(s, "utf8") >= 32, "must be at least 32 bytes (try: openssl rand -base64 48)"),
    // Encrypts the per-store WooCommerce secrets stored in the database: exactly 32 bytes, base64.
    // Generate one with: openssl rand -base64 32. Losing it makes the stored secrets unreadable (stores re-enter them).
    SECRETS_ENCRYPTION_KEY: z.string().refine((value) => {
      try {
        parseEncryptionKey(value);
        return true;
      } catch {
        return false;
      }
    }, "must be exactly 32 bytes of base64 (try: openssl rand -base64 32)"),
    // Comma-separated exact origins (scheme://host[:port]) of the web app(s) allowed to call this API.
    ALLOWED_ORIGINS: z.string().optional(),
    // Reverse proxies in front of the API. Too high lets clients spoof their IP and dodge rate limits;
    // too low makes every client look like the proxy. 0 = none.
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
    // How often the API pulls from connected WooCommerce shops and retries failed events. 0 turns the job off.
    WOO_SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(0).max(1440).default(15),
    // Stripe billing is optional: with none set, POST /webhooks/stripe and the /billing routes do not exist. Set ALL THREE to turn it on.
    // The key's mode (sk_test_ or sk_live_) decides which events are applied; events from the other mode are skipped.
    STRIPE_SECRET_KEY: z.string().regex(/^(sk|rk)_(test|live)_\S+$/, "must be a Stripe secret key (sk_test_... or sk_live_...)").optional(),
    STRIPE_WEBHOOK_SECRET: z.string().regex(/^whsec_\S+$/, "must be a Stripe webhook signing secret (whsec_...)").optional(),
    // The one Stripe Price (price_...) the subscription is sold at. Create it in the Stripe Dashboard.
    STRIPE_PRICE_ID: z.string().regex(/^price_\S+$/, "must be a Stripe price id (price_...)").optional(),
    // Where the web app lives (an origin, no path). Stripe sends owners back here after checkout or the billing portal.
    // Defaults to the first ALLOWED_ORIGINS entry.
    APP_BASE_URL: z.string().optional(),
    // Customer email (the "your order shipped" message) goes through Resend. Set BOTH to turn it on. NOTIFY_FROM must be an
    // address on a domain verified in Resend, e.g. "Boxtopus <orders@yourdomain.com>". With neither set, development prints
    // the email to the console, and production sends nothing and keeps the notifications queued until it is configured.
    RESEND_API_KEY: z.string().regex(/^re_\S+$/, "must be a Resend API key (re_...)").optional(),
    NOTIFY_FROM: z
      .string()
      .max(200)
      .refine(
        (v) => /^[^\r\n<>@\s]+@[^\r\n<>@\s]+$/.test(v) || /^[^\r\n<>]*<[^\r\n<>@\s]+@[^\r\n<>@\s]+>$/.test(v),
        'must be an address or "Name <address>", on one line',
      )
      .optional(),
    // The AI assistant (daily summary, reply drafts) is optional: with AI_PROVIDER unset its routes do not exist.
    //   mock       canned answers, development and tests only (refused in production)
    //   anthropic  needs ANTHROPIC_API_KEY; AI_MODEL defaults to claude-sonnet-5-5
    //   bedrock    needs AWS_BEARER_TOKEN_BEDROCK (a Bedrock API key), AWS_REGION and AI_MODEL (a model or inference-profile id)
    AI_PROVIDER: z.enum(["mock", "anthropic", "bedrock"]).optional(),
    ANTHROPIC_API_KEY: z.string().regex(/^sk-ant-\S+$/, "must be an Anthropic API key (sk-ant-...)").optional(),
    AI_MODEL: z.string().min(3).max(200).regex(/^\S+$/, "must not contain spaces").optional(),
    AWS_BEARER_TOKEN_BEDROCK: z.string().min(10).optional(),
    AWS_REGION: z.string().regex(/^[a-z]{2}(-[a-z]+)+-\d{1,2}$/, "must be an AWS region such as us-east-1").optional(),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    // "gcp" writes Google Cloud Logging's field names (severity, message) so Cloud Run shows levels correctly.
    LOG_FORMAT: z.enum(["json", "gcp"]).default("json"),
  })
  .superRefine((env, ctx) => {
    const production = env.NODE_ENV === "production";

    if (production && env.JWT_SECRET.startsWith(PLACEHOLDER_SECRET_PREFIX)) {
      ctx.addIssue({ code: "custom", path: ["JWT_SECRET"], message: "is the placeholder from .env.example; generate a real one" });
    }

    if (production && Buffer.from(env.SECRETS_ENCRYPTION_KEY, "base64").toString("utf8").startsWith(PLACEHOLDER_SECRET_PREFIX)) {
      ctx.addIssue({ code: "custom", path: ["SECRETS_ENCRYPTION_KEY"], message: "is the placeholder from .env.example; generate a real one" });
    }

    if (Boolean(env.RESEND_API_KEY) !== Boolean(env.NOTIFY_FROM)) {
      ctx.addIssue({ code: "custom", path: ["NOTIFY_FROM"], message: "RESEND_API_KEY and NOTIFY_FROM must be set together" });
    }

    if (env.AI_PROVIDER === "anthropic" && !env.ANTHROPIC_API_KEY) {
      ctx.addIssue({ code: "custom", path: ["ANTHROPIC_API_KEY"], message: "is required when AI_PROVIDER=anthropic" });
    }
    if (env.AI_PROVIDER === "bedrock") {
      for (const key of ["AWS_BEARER_TOKEN_BEDROCK", "AWS_REGION", "AI_MODEL"] as const) {
        if (!env[key]) ctx.addIssue({ code: "custom", path: [key], message: "is required when AI_PROVIDER=bedrock" });
      }
    }
    if (production && env.AI_PROVIDER === "mock") {
      ctx.addIssue({ code: "custom", path: ["AI_PROVIDER"], message: "mock is for development and tests; not allowed in production" });
    }

    const stripeSet = [env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET, env.STRIPE_PRICE_ID].filter(Boolean).length;
    if (stripeSet !== 0 && stripeSet !== 3) {
      ctx.addIssue({ code: "custom", path: ["STRIPE_WEBHOOK_SECRET"], message: "STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET and STRIPE_PRICE_ID must be set together" });
    }
    if (env.APP_BASE_URL) {
      const problem = originProblem(env.APP_BASE_URL);
      if (problem) {
        ctx.addIssue({ code: "custom", path: ["APP_BASE_URL"], message: `"${env.APP_BASE_URL}" ${problem}` });
      } else if (production && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(env.APP_BASE_URL).hostname)) {
        ctx.addIssue({ code: "custom", path: ["APP_BASE_URL"], message: `"${env.APP_BASE_URL}" is a local address; not allowed in production` });
      }
    }
    if (production && env.STRIPE_SECRET_KEY?.includes("_test_")) {
      ctx.addIssue({ code: "custom", path: ["STRIPE_SECRET_KEY"], message: "is a test-mode key; not allowed in production" });
    }

    const raw = env.ALLOWED_ORIGINS?.trim();
    if (production && !raw) {
      ctx.addIssue({ code: "custom", path: ["ALLOWED_ORIGINS"], message: "is required in production" });
    }
    for (const origin of splitOrigins(raw)) {
      const problem = originProblem(origin);
      if (problem) {
        ctx.addIssue({ code: "custom", path: ["ALLOWED_ORIGINS"], message: `"${origin}" ${problem}` });
      } else if (production && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(origin).hostname)) {
        ctx.addIssue({ code: "custom", path: ["ALLOWED_ORIGINS"], message: `"${origin}" is a local address; not allowed in production` });
      }
    }
  })
  .transform((env) => ({
    ...env,
    ALLOWED_ORIGINS: env.ALLOWED_ORIGINS?.trim() ? splitOrigins(env.ALLOWED_ORIGINS) : DEV_ORIGINS,
  }));

export type Env = z.infer<typeof EnvSchema>;

function splitOrigins(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** An origin is exactly scheme + host + optional port: no wildcard, no path, no trailing slash. */
function originProblem(origin: string): string | null {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return "is not a valid URL";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "must use http or https";
  if (url.origin !== origin) return "must be an origin only (no path or trailing slash)";
  return null;
}

/** Parse and validate. Throws one readable error listing every problem at once. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
