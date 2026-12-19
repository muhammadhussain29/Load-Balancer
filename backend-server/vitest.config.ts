import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globalSetup: ["tests/global-setup.ts"],
    setupFiles: ["tests/setup-env.ts"],
    // All suites share one test database, so run files sequentially
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
