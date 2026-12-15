import { defineConfig } from "@playwright/test";

const WEB_URL = "http://localhost:3000";
const API_URL = "http://localhost:4000";
const CI = Boolean(process.env["CI"]);

/**
 * One flow, end to end, in a real browser: sign in, filter the orders, download the CSV.
 * It runs against the SEEDED database (`pnpm db:seed`) and starts the API and the web app itself.
 * Locally it reuses servers you already have running and drives your installed Chrome (no browser download);
 * in CI it starts fresh servers and uses Playwright's own Chromium (`playwright install chromium`).
 */
export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  retries: CI ? 1 : 0,
  reporter: CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: WEB_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Locally: your installed Chrome. In CI: Playwright's Chromium. E2E_CHROME=1 forces Chrome (to try the CI path on a laptop).
    ...(!CI || process.env["E2E_CHROME"] ? { channel: "chrome" } : {}),
  },
  webServer: [
    {
      command: "pnpm --filter @boxtopus/api exec tsx --env-file=../../.env src/index.ts",
      url: `${API_URL}/health/ready`,
      reuseExistingServer: !CI,
      timeout: 60_000,
      env: { ALLOWED_ORIGINS: WEB_URL, WOO_SYNC_INTERVAL_MINUTES: "0" },
    },
    {
      command: CI ? "pnpm --filter @boxtopus/web start" : "pnpm --filter @boxtopus/web dev",
      url: `${WEB_URL}/login`,
      reuseExistingServer: !CI,
      timeout: 120_000,
    },
  ],
});
