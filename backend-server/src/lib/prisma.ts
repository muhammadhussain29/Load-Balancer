import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";
import { env } from "../config/env.js";
import { HttpError } from "./http.js";

let client: PrismaClient | null = null;

/** True when a database connection string is configured. */
export const databaseConfigured = Boolean(env.DATABASE_URL);

/**
 * Lazily constructed Prisma client. The backend still starts (health, simulation and
 * echo endpoints keep working) when no database is configured; data endpoints then
 * answer 503 instead of crashing the process.
 */
export function db(): PrismaClient {
  if (!env.DATABASE_URL) {
    throw new HttpError(503, "DATABASE_NOT_CONFIGURED", "Database is not configured on this instance");
  }
  if (!client) {
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: env.DATABASE_URL, max: 10 }),
    });
  }
  return client;
}

/** Cheap connectivity probe used by /ready and /api/system/info. */
export async function pingDatabase(): Promise<"up" | "down" | "not_configured"> {
  if (!databaseConfigured) return "not_configured";
  try {
    await db().$queryRaw`SELECT 1`;
    return "up";
  } catch {
    return "down";
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (client) await client.$disconnect();
}
