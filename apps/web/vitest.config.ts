import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      // Only the plain TypeScript modules are unit-tested; pages and components are covered by the E2E flow.
      include: ["src/lib/**/*.ts"],
      exclude: ["src/lib/**/*.test.ts"],
      reporter: ["text-summary", "text"],
      // Just under the measured baseline (2026-12-15): a drop fails the coverage run, small gains do not need an edit.
      thresholds: { statements: 80, branches: 85, functions: 70, lines: 78 },
    },
  },
});
