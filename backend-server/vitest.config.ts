import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globalSetup: ["tests/global-setup.ts"],
    setupFiles: ["tests/setup-env.ts"],
    // All suites share one test database, so run files sequentially
    fileParallelism: false,
    testTimeout: 20_000,
    // graphql 17 ships a separate "development" build; let Vite resolve graphql-http too,
    // so both see the same graphql instance (plain Node resolves one build for both)
    server: { deps: { inline: ["graphql-http"] } },
    hookTimeout: 60_000,
  },
});
