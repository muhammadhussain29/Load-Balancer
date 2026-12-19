import { defineConfig } from "prisma/config";

// Load backend-server/.env for local CLI usage (Docker passes real env vars instead)
try {
  process.loadEnvFile();
} catch {
  /* no .env file */
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env.DATABASE_URL ?? "postgresql://nexus:nexus@localhost:5433/nexus",
  },
});
