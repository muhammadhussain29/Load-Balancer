import crypto from "node:crypto";
import os from "node:os";

/**
 * Centralized configuration for the HTTP Load Balancer.
 * Single source of truth for backend servers, timeouts, intervals, security parameters, and limits.
 */

// Parse backend servers from environment variable or use defaults
function parseBackendServers() {
  if (process.env.BACKEND_SERVERS) {
    return process.env.BACKEND_SERVERS.split(",").map((entry) => {
      const parts = entry.trim().split(":");
      // Format: id:host:port
      if (parts.length === 3) {
        return {
          id: parts[0].trim(),
          host: parts[1].trim(),
          port: parseInt(parts[2].trim(), 10)
        };
      }
      // Format: host:port
      if (parts.length === 2) {
        const port = parseInt(parts[1].trim(), 10);
        return {
          id: `server-${port}`,
          host: parts[0].trim(),
          port
        };
      }
      throw new Error(`Invalid BACKEND_SERVERS format: ${entry}`);
    });
  }

  // Default initial 3 backend servers
  return [
    { id: "server-1", host: "localhost", port: 8001 },
    { id: "server-2", host: "localhost", port: 8002 },
    { id: "server-3", host: "localhost", port: 8003 }
  ];
}

// Parse allowed backend hosts for SSRF protection
function parseAllowedBackendHosts() {
  if (process.env.ALLOWED_BACKEND_HOSTS) {
    return process.env.ALLOWED_BACKEND_HOSTS.split(",")
      .map((h) => h.trim())
      .filter(Boolean);
  }
  // Default to localhost development environment
  return ["localhost", "127.0.0.1", "::1"];
}

// Parse CORS allowed origins
function parseCorsAllowedOrigins() {
  if (process.env.CORS_ALLOWED_ORIGINS) {
    return process.env.CORS_ALLOWED_ORIGINS.split(",")
      .map((o) => o.trim())
      .filter(Boolean);
  }
  return ["http://localhost:3000", "http://127.0.0.1:3000"];
}

// Initialize admin API key without hardcoding secrets
function getAdminApiKey() {
  if (process.env.ADMIN_API_KEY && process.env.ADMIN_API_KEY.trim()) {
    return process.env.ADMIN_API_KEY.trim();
  }
  // If no key provided in environment, generate an ephemeral cryptographically secure key
  const ephemeralKey = crypto.randomBytes(24).toString("hex");
  if (process.env.NODE_ENV !== "test") {
    // The key itself is never logged
    console.warn("[Security Warning] ADMIN_API_KEY is not set; using a random per-process key (API-key access disabled in practice).");
  }
  return ephemeralKey;
}

const isProduction = process.env.NODE_ENV === "production";
const flag = (name, fallback) => {
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;
  return v === "true" || v === "1";
};

export const config = {
  port: parseInt(process.env.PORT || "9000", 10),
  isProduction,
  // Management API on its own listener (data plane and admin plane separated).
  // Unset: served on the proxy port under /api/dashboard (local development, tests).
  adminPort: process.env.ADMIN_PORT ? parseInt(process.env.ADMIN_PORT, 10) : null,
  auth: {
    // Signs dashboard session tokens; a random per-process secret if unset (sessions then
    // end on restart and differ between replicas, so set it outside local development)
    sessionSecret: process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString("hex"),
    sessionSecretConfigured: Boolean(process.env.SESSION_SECRET?.trim()),
    sessionTtlSeconds: parseInt(process.env.SESSION_TTL_SECONDS || String(8 * 3600), 10),
    // Reads of the management API need credentials too (telemetry reveals topology)
    requireAuthForReads: flag("MANAGEMENT_READ_AUTH", true),
    // First dashboard administrator, created once when no users exist
    bootstrapUsername: process.env.DASHBOARD_ADMIN_USERNAME?.trim() || "admin",
    bootstrapPassword: process.env.DASHBOARD_ADMIN_PASSWORD || "",
    loginMaxFailures: parseInt(process.env.LOGIN_MAX_FAILURES || "5", 10),
    loginLockoutSeconds: parseInt(process.env.LOGIN_LOCKOUT_SECONDS || "900", 10)
  },
  // Failure injection into backends (development/testing feature). Off by default in
  // production; the shared token authenticates the LB to the backends' /_simulation.
  simulation: {
    enabled: flag("SIMULATION_ENABLED", !isProduction),
    token: process.env.SIMULATION_TOKEN || ""
  },
  // Request and health history in Postgres (when the control plane database is configured)
  history: {
    requestLogEnabled: flag("REQUEST_LOG_PERSIST", true),
    flushIntervalMs: parseInt(process.env.REQUEST_LOG_FLUSH_MS || "1000", 10),
    maxQueue: parseInt(process.env.REQUEST_LOG_MAX_QUEUE || "5000", 10),
    requestRetentionDays: parseInt(process.env.REQUEST_LOG_RETENTION_DAYS || "7", 10),
    healthRetentionDays: parseInt(process.env.HEALTH_HISTORY_RETENTION_DAYS || "30", 10),
    metricsRetentionDays: parseInt(process.env.METRICS_RETENTION_DAYS || "30", 10)
  },
  adminApiKey: getAdminApiKey(),
  allowedBackendHosts: parseAllowedBackendHosts(),
  corsAllowedOrigins: parseCorsAllowedOrigins(),
  healthCheck: {
    intervalMs: parseInt(process.env.HEALTH_CHECK_INTERVAL_MS || "5000", 10),
    timeoutMs: parseInt(process.env.HEALTH_CHECK_TIMEOUT_MS || "2000", 10),
    path: "/health",
    // Consecutive failed probes before a healthy server is taken out of rotation (fall),
    // and consecutive successful probes before an unhealthy one returns (rise)
    fall: Math.max(1, parseInt(process.env.HEALTH_CHECK_FALL || "3", 10)),
    rise: Math.max(1, parseInt(process.env.HEALTH_CHECK_RISE || "2", 10))
  },
  proxy: {
    timeoutMs: parseInt(process.env.PROXY_TIMEOUT_MS || "10000", 10),
    // Requests with larger bodies are rejected with 413 (must exceed the backend's upload limit)
    maxBodyBytes: parseInt(process.env.PROXY_MAX_BODY_BYTES || String(10 * 1024 * 1024), 10),
    // Bodies up to this size are kept in memory so a failed attempt can be replayed on
    // another backend; larger bodies stream straight through and are never retried.
    replayBufferBytes: parseInt(process.env.PROXY_REPLAY_BUFFER_BYTES || String(1024 * 1024), 10)
  },
  metrics: {
    requestHistoryLimit: parseInt(process.env.REQUEST_HISTORY_LIMIT || "100", 10)
  },
  loadTest: {
    maxRequests: parseInt(process.env.LOAD_TEST_MAX_REQUESTS || "100000", 10),
    maxConcurrency: parseInt(process.env.LOAD_TEST_MAX_CONCURRENCY || "500", 10),
    defaultTimeoutMs: parseInt(process.env.LOAD_TEST_TIMEOUT_MS || "10000", 10),
    maxDurationSeconds: parseInt(process.env.LOAD_TEST_MAX_DURATION_SECONDS || "300", 10)
  },
  circuitBreaker: {
    failureThreshold: parseInt(process.env.CB_FAILURE_THRESHOLD || "5", 10),
    openDurationMs: parseInt(process.env.CB_OPEN_DURATION_MS || "10000", 10),
    halfOpenProbeLimit: parseInt(process.env.CB_HALF_OPEN_PROBE_LIMIT || "1", 10),
    recoverySuccessThreshold: parseInt(process.env.CB_RECOVERY_SUCCESS_THRESHOLD || "2", 10),
    // Treat upstream 5xx responses as circuit-breaker failures (set CB_COUNT_5XX=false to disable)
    countServerErrors: process.env.CB_COUNT_5XX !== "false"
  },
  retry: {
    maxRetries: parseInt(process.env.PROXY_MAX_RETRIES || "2", 10),
    // Upstream statuses retried on another backend (idempotent methods, replayable body only)
    retryableStatusCodes: (process.env.PROXY_RETRYABLE_STATUS_CODES || "502,503")
      .split(",")
      .map((c) => parseInt(c.trim(), 10))
      .filter((c) => Number.isInteger(c) && c >= 500 && c <= 599),
    idempotentMethods: ["GET", "HEAD", "PUT", "DELETE", "OPTIONS"],
    // Jittered pause before a retry, scaled by attempt number
    backoffBaseMs: parseInt(process.env.PROXY_RETRY_BACKOFF_MS || "25", 10),
    // Retry budget: retries may not exceed this share of requests in the window (plus a
    // small floor), so a struggling cluster is not hit by a retry storm
    budgetRatio: parseFloat(process.env.PROXY_RETRY_BUDGET_RATIO || "0.2"),
    budgetMinRetries: parseInt(process.env.PROXY_RETRY_BUDGET_MIN || "10", 10),
    budgetWindowMs: parseInt(process.env.PROXY_RETRY_BUDGET_WINDOW_MS || "10000", 10)
  },
  shutdown: {
    deadlineMs: parseInt(process.env.SHUTDOWN_DEADLINE_MS || "10000", 10)
  },
  connection: {
    keepAliveTimeout: parseInt(process.env.SERVER_KEEPALIVE_TIMEOUT_MS || "65000", 10),
    headersTimeout: parseInt(process.env.SERVER_HEADERS_TIMEOUT_MS || "66000", 10),
    requestTimeout: parseInt(process.env.SERVER_REQUEST_TIMEOUT_MS || "30000", 10),
    proxyKeepAliveMsecs: parseInt(process.env.PROXY_KEEPALIVE_MSECS || "5000", 10),
    proxyMaxSockets: parseInt(process.env.PROXY_MAX_SOCKETS || "100", 10),
    proxyMaxFreeSockets: parseInt(process.env.PROXY_MAX_FREE_SOCKETS || "20", 10),
    // Upper bound of concurrent proxied event streams per backend (separate pool)
    proxyMaxStreamSockets: parseInt(process.env.PROXY_MAX_STREAM_SOCKETS || "1000", 10),
    proxyConnectTimeoutMs: parseInt(process.env.PROXY_CONNECT_TIMEOUT_MS || "2000", 10)
  },
  // Shared state (rate-limit buckets, cluster event bus). Optional: everything degrades
  // to per-instance in-memory behaviour when Redis is not configured or unreachable.
  redis: {
    url: process.env.REDIS_URL || null,
    keyPrefix: process.env.REDIS_KEY_PREFIX || "nexus:lb:"
  },
  // Persistent configuration + audit log in Postgres. Unset → in-memory only.
  // Deliberately not DATABASE_URL, so tools and tests that set that never touch it.
  controlPlane: {
    databaseUrl: process.env.LB_DATABASE_URL || "",
    schema: process.env.LB_DATABASE_SCHEMA || "lb_config",
    connectTimeoutMs: parseInt(process.env.LB_DATABASE_CONNECT_TIMEOUT_MS || "30000", 10)
  },
  // Live dashboard feed (GET /api/dashboard/stream): how often changed topics are pushed
  dashboardStream: {
    intervalMs: parseInt(process.env.DASHBOARD_STREAM_INTERVAL_MS || "1000", 10)
  },
  // Identifies this load balancer replica in shared events and responses
  instanceId: process.env.LB_INSTANCE_ID || os.hostname(),
  rateLimit: {
    enabled: process.env.RATE_LIMIT_ENABLED !== "false",
    // Token bucket per client IP: burst capacity and sustained refill rate
    capacity: parseInt(process.env.RATE_LIMIT_CAPACITY || "200", 10),
    refillPerSecond: parseFloat(process.env.RATE_LIMIT_REFILL_PER_SEC || "100")
  },
  servers: parseBackendServers()
};

/**
 * Problems that make the configuration unsafe for production. The server refuses to
 * start and names them, instead of silently degrading.
 * @returns {string[]} empty when acceptable (always empty outside production)
 */
export function productionConfigProblems(env = process.env) {
  if (env.NODE_ENV !== "production") return [];
  const problems = [];
  const key = env.ADMIN_API_KEY?.trim();
  if (!key) problems.push("ADMIN_API_KEY is required");
  else if (key.length < 16) problems.push("ADMIN_API_KEY must be at least 16 characters");
  if (!env.SESSION_SECRET?.trim()) problems.push("SESSION_SECRET is required (signs dashboard sessions)");
  if (!env.LB_DATABASE_URL?.trim() && env.LB_ALLOW_IN_MEMORY_CONFIG !== "true") {
    problems.push("LB_DATABASE_URL is required (or set LB_ALLOW_IN_MEMORY_CONFIG=true to run without persistence)");
  }
  if (env.SIMULATION_ENABLED === "true" && !env.SIMULATION_TOKEN?.trim()) {
    problems.push("SIMULATION_TOKEN is required when SIMULATION_ENABLED=true in production");
  }
  return problems;
}
