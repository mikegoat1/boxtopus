import path from "node:path";
import { fileURLToPath } from "node:url";

export const TEST_DB_NAME = "boxtopus_test";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Dev database URL with the database name swapped to the test database. Same server, same credentials. */
export function testDatabaseUrl(): string {
  try {
    // Node's built-in .env loader; never overrides a variable that is already set (CI provides its own).
    process.loadEnvFile(path.resolve(here, "../../../.env"));
  } catch {
    // no .env file: rely on the environment
  }
  const base = process.env["DATABASE_URL"];
  if (!base) throw new Error("DATABASE_URL is not set (copy .env.example to .env).");
  const url = new URL(base);
  url.pathname = `/${TEST_DB_NAME}`;
  return url.toString();
}

/** The dev database URL (used only to prove the safety guard refuses it). */
export function devDatabaseUrl(): string {
  const url = new URL(testDatabaseUrl());
  url.pathname = "/boxtopus";
  return url.toString();
}

/** A fixed secret for tests only (at least 32 bytes). Never used outside the test process. */
export const TEST_JWT_SECRET = "test-only-secret-0123456789-abcdefghijklmnop";

/** A fixed 32-byte key for tests only: encrypts Woo secrets inside the test process. */
export const TEST_SECRETS_KEY = Buffer.from("test-only-secrets-key-0123456789");
