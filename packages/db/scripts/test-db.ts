import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import pg from "pg";

/**
 * Prepare the TEST database used by the API's automated tests.
 *   1. Create `boxtopus_test` if it does not exist (never touches any other database).
 *   2. Apply every migration to it (`prisma migrate deploy`: non-interactive, never resets).
 *
 * Idempotent: safe to run before every test run.
 */
const TEST_DB_NAME = "boxtopus_test";

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../.env"), quiet: true });

const baseUrl = process.env["DATABASE_URL"];
if (!baseUrl) {
  console.error("DATABASE_URL is not set (copy .env.example to .env).");
  process.exit(1);
}

// Same server and credentials as the dev database, different database name.
const testUrl = new URL(baseUrl);
testUrl.pathname = `/${TEST_DB_NAME}`;

// Connect to the maintenance database to create the test database.
const adminUrl = new URL(baseUrl);
adminUrl.pathname = "/postgres";

const admin = new pg.Client({ connectionString: adminUrl.toString() });
await admin.connect();
try {
  const exists = await admin.query("select 1 from pg_database where datname = $1", [TEST_DB_NAME]);
  if (exists.rowCount === 0) {
    // CREATE DATABASE cannot take a bind parameter; TEST_DB_NAME is a constant, not user input.
    await admin.query(`create database ${TEST_DB_NAME}`);
    console.log(`created database ${TEST_DB_NAME}`);
  }
} finally {
  await admin.end();
}

// prisma.config.ts loads the root .env, but dotenv never overrides a variable that is already set,
// so this DATABASE_URL wins and the migrations land in the test database.
execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
  cwd: path.resolve(here, ".."),
  env: { ...process.env, DATABASE_URL: testUrl.toString() },
  stdio: "inherit",
});
console.log(`test database ready: ${TEST_DB_NAME}`);
