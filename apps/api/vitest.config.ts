import { defineConfig } from "vitest/config";
import { testDatabaseUrl } from "./test/test-env.js";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["./test/global-setup.ts"],
    // Test files run one at a time against ONE shared test database (simple and safe at this size).
    // Revisit with per-worker databases if the suite becomes slow.
    fileParallelism: false,
    // Prisma and other native modules can crash under worker threads; child processes are safe.
    pool: "forks",
    testTimeout: 15_000,
    // Applied to the test workers (NOT visible to globalSetup, which computes the URL itself).
    env: {
      NODE_ENV: "test",
      DATABASE_URL: testDatabaseUrl(),
    },
  },
});
