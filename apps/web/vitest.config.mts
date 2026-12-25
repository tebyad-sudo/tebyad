import { defineConfig } from "vitest/config";

/** Unit tests for the web app's pure logic (no browser). Browser tests: e2e/smoke.mjs. */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: { include: ["src/**/*.test.ts", "src/**/*.test.tsx"], environment: "node" },
});
