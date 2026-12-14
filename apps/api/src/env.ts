import { z } from "zod";

/**
 * Environment validated ONCE at boot. A bad config should crash at startup, not on the first request.
 * Zod 4: a `z.coerce.*` field with a missing key throws, so every default is spelled out with `.default()`.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  DATABASE_URL: z.url(),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  // Signs session tokens. Neither jose nor jsonwebtoken rejects a short HS256 secret, so WE enforce the
  // length: at least 32 bytes (HS256 uses a 256-bit key). Generate one with: openssl rand -base64 48
  JWT_SECRET: z
    .string()
    .refine((s) => Buffer.byteLength(s, "utf8") >= 32, "must be at least 32 bytes (try: openssl rand -base64 48)"),
});

export type Env = z.infer<typeof EnvSchema>;

/** Parse and validate. Throws one readable error listing every problem at once. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
