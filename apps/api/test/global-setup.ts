import { execFileSync } from "node:child_process";
import { testDatabaseUrl } from "./test-env.js";

/** Runs once, in the main process, before any test file: create boxtopus_test and apply migrations. */
export default function setup(): void {
  testDatabaseUrl(); // fail early with a clear message if DATABASE_URL is missing
  execFileSync("pnpm", ["--filter", "@boxtopus/db", "test-db"], { stdio: "inherit", env: process.env });
}
