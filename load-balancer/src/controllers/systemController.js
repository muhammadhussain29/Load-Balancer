import { config } from "../config/servers.js";
import { serverPool } from "../core/serverPool.js";
import { retryBudget } from "../proxy/retryBudget.js";
import { controlPlane } from "../services/controlPlane.js";
import { historyStore } from "../services/historyStore.js";
import { metricsService } from "../services/metricsService.js";
import { redisClient } from "../services/redisClient.js";
import { userStore } from "../services/userStore.js";
import { strategyManager } from "../strategies/strategyManager.js";
import { errorResponse, successResponse } from "../utils/response.js";

const intParam = (value, { min, max, fallback }) => {
  if (value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : NaN;
};

/**
 * Effective configuration (secrets are reported only as configured / not configured),
 * stored history queries and the security posture.
 */
export const systemController = {
  getSystem(req, res) {
    return successResponse(res, {
      instance_id: config.instanceId,
      node_env: process.env.NODE_ENV || "development",
      uptime_seconds: Math.round(process.uptime()),
      listeners: { proxy_port: config.port, admin_port: config.adminPort, admin_plane_separate: Boolean(config.adminPort) },
      security: {
        admin_api_key: process.env.ADMIN_API_KEY?.trim() ? "configured" : "ephemeral (random per process)",
        session_secret: config.auth.sessionSecretConfigured ? "configured" : "ephemeral (sessions end on restart)",
        session_ttl_seconds: config.auth.sessionTtlSeconds,
        management_read_auth: config.auth.requireAuthForReads,
        login_lockout: { max_failures: config.auth.loginMaxFailures, lockout_seconds: config.auth.loginLockoutSeconds },
        dashboard_users: userStore.users.size,
        users_persistent: userStore.persistent,
        cors_allowed_origins: config.corsAllowedOrigins,
        allowed_backend_hosts: config.allowedBackendHosts,
        simulation_enabled: config.simulation.enabled,
        simulation_token: config.simulation.token ? "configured" : "not configured"
      },
      proxy: config.proxy,
      retry: { ...config.retry, budget: retryBudget.status() },
      circuit_breaker: config.circuitBreaker,
      health_check: config.healthCheck,
      load_test: config.loadTest,
      connection: config.connection,
      algorithm: strategyManager.getActiveAlgorithmId(),
      servers: serverPool.getAllServers().length,
      persistence: controlPlane.status(),
      history: historyStore.status(),
      redis: redisClient.status()
    });
  },

  async getHealthHistory(req, res) {
    const limit = intParam(req.query.limit, { min: 1, max: 500, fallback: 100 });
    if (Number.isNaN(limit)) return errorResponse(res, "Query 'limit' must be an integer between 1 and 500", 400);
    const serverId = typeof req.query.serverId === "string" && req.query.serverId ? req.query.serverId : undefined;
    try {
      return successResponse(res, await historyStore.healthHistory({ serverId, limit }));
    } catch (err) {
      return errorResponse(res, `Health history unavailable: ${err.message}`, 503);
    }
  },

  /** Stored request log (Postgres): filters + keyset paging. Falls back to the in-memory window. */
  async getRequestLog(req, res) {
    const limit = intParam(req.query.limit, { min: 1, max: 100, fallback: 50 });
    const before = intParam(req.query.before, { min: 1, max: Number.MAX_SAFE_INTEGER, fallback: undefined });
    if (Number.isNaN(limit)) return errorResponse(res, "Query 'limit' must be an integer between 1 and 100", 400);
    if (Number.isNaN(before)) return errorResponse(res, "Query 'before' must be a positive integer cursor", 400);
    const { serverId, status, method, search, from, to } = req.query;
    if (status !== undefined && !/^([1-5]xx|error|[1-5]\d\d)$/.test(String(status))) {
      return errorResponse(res, "Query 'status' must be 2xx/3xx/4xx/5xx, 'error' or a status code", 400);
    }
    if (method !== undefined && !/^[A-Z]{3,7}$/.test(String(method))) {
      return errorResponse(res, "Query 'method' must be an HTTP method", 400);
    }
    for (const [name, value] of [["from", from], ["to", to]]) {
      if (value !== undefined && Number.isNaN(Date.parse(String(value)))) {
        return errorResponse(res, `Query '${name}' must be an ISO-8601 timestamp`, 400);
      }
    }
    if (!historyStore.enabled) {
      return successResponse(res, {
        items: metricsService.recentRequests.slice(0, limit),
        next_cursor: null,
        source: "memory"
      });
    }
    try {
      return successResponse(
        res,
        await historyStore.requestLog({
          limit,
          before,
          serverId: serverId ? String(serverId).slice(0, 64) : undefined,
          status: status ? String(status) : undefined,
          method: method ? String(method) : undefined,
          search: search ? String(search).slice(0, 200) : undefined,
          from: from ? String(from) : undefined,
          to: to ? String(to) : undefined
        })
      );
    } catch (err) {
      return errorResponse(res, `Request log unavailable: ${err.message}`, 503);
    }
  },

  async getMetricsHistory(req, res) {
    const minutes = intParam(req.query.minutes, { min: 5, max: 10080, fallback: 60 });
    if (Number.isNaN(minutes)) return errorResponse(res, "Query 'minutes' must be an integer between 5 and 10080", 400);
    if (!historyStore.enabled) {
      return errorResponse(res, "Traffic history needs the control-plane database (LB_DATABASE_URL)", 503, {
        code: "HISTORY_UNAVAILABLE"
      });
    }
    try {
      return successResponse(res, { minutes, ...(await historyStore.metricsHistory({ minutes })) });
    } catch (err) {
      return errorResponse(res, `Traffic history unavailable: ${err.message}`, 503);
    }
  }
};
