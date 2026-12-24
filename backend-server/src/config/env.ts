import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

// Load backend-server/.env when running on the host. Existing env vars always win,
// so Docker / test harness values are never overridden.
const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(envFile) && process.env.NODE_ENV !== "test") {
  process.loadEnvFile(envFile);
}

/** Reads `--flag=value` or `--flag value` from the command line. */
function cliArg(flag: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith(`--${flag}=`)) return args[i].slice(flag.length + 3);
    if (args[i] === `--${flag}` && i + 1 < args.length) return args[i + 1];
  }
  return undefined;
}

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8001),
  SERVER_ID: z.string().min(1).optional(),
  RESPONSE_DELAY: z.coerce.number().int().min(0).max(30000).default(0),
  DATABASE_URL: z.string().url().optional(),
  JWT_SECRET: z.string().min(16).optional(),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  UPLOAD_DIR: z.string().default("uploads"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  REDIS_URL: z.string().url().optional(),
  CACHE_TTL_SECONDS: z.coerce.number().int().min(1).max(86400).default(60),
  WEBHOOK_SECRET: z.string().min(16).optional(),
  WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().min(10).max(3600).default(300),
  TICKER_INTERVAL_MS: z.coerce.number().int().min(100).max(60000).default(1000),
  JOBS_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  // Failure simulation (/_simulation, ?delay=): development/testing feature, off by default
  // in production. When SIMULATION_TOKEN is set, /_simulation requires it in x-simulation-token.
  SIMULATION_ENABLED: z.enum(["true", "false"]).optional(),
  SIMULATION_TOKEN: z.string().min(16).optional(),
});

const parsed = schema.safeParse({
  ...process.env,
  PORT: cliArg("port") ?? process.env.PORT,
  SERVER_ID: cliArg("id") ?? process.env.SERVER_ID,
  RESPONSE_DELAY: cliArg("delay") ?? process.env.RESPONSE_DELAY,
  DATABASE_URL: process.env.DATABASE_URL || undefined,
  JWT_SECRET: process.env.JWT_SECRET || undefined,
  REDIS_URL: process.env.REDIS_URL || undefined,
  WEBHOOK_SECRET: process.env.WEBHOOK_SECRET || undefined,
  SIMULATION_ENABLED: process.env.SIMULATION_ENABLED || undefined,
  SIMULATION_TOKEN: process.env.SIMULATION_TOKEN || undefined,
});

if (!parsed.success) {
  console.error("Invalid backend configuration:", z.prettifyError(parsed.error));
  process.exit(1);
}

const raw = parsed.data;

/** True when no JWT secret was provided (only acceptable outside production). */
export const usingDefaultJwtSecret = !raw.JWT_SECRET;
/** True when no webhook signing secret was provided (only acceptable outside production). */
export const usingDefaultWebhookSecret = !raw.WEBHOOK_SECRET;

export const env = {
  ...raw,
  SIMULATION_ENABLED: raw.SIMULATION_ENABLED ? raw.SIMULATION_ENABLED === "true" : raw.NODE_ENV !== "production",
  SERVER_ID: raw.SERVER_ID ?? `server-${raw.PORT}`,
  JWT_SECRET: raw.JWT_SECRET ?? "dev-only-insecure-jwt-secret",
  WEBHOOK_SECRET: raw.WEBHOOK_SECRET ?? "dev-only-insecure-webhook-secret",
};

export type Env = typeof env;
