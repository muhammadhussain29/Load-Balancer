import http from "node:http";
import { serverPool } from "../core/serverPool.js";
import { strategyManager } from "../strategies/strategyManager.js";
import { metricsService } from "../services/metricsService.js";
import { healthChecker } from "../services/healthChecker.js";
import { validateBackendHost } from "../utils/ssrfValidator.js";
import { successResponse, errorResponse } from "../utils/response.js";
import { config } from "../config/servers.js";
import { redisClient } from "../services/redisClient.js";
import { rateLimiter } from "../services/rateLimiter.js";
import { streamRegistry } from "../proxy/streamRegistry.js";
import { controlPlane } from "../services/controlPlane.js";

/**
 * Sends simulation payload to backend instance asynchronously.
 * Does not fail if backend is offline.
 */
function syncBackendSimulation(host, port, payload) {
  return new Promise((resolve) => {
    const data = JSON.stringify(payload);
    const options = {
      hostname: host,
      port: port,
      path: "/_simulation",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(data),
        ...(config.simulation.token ? { "x-simulation-token": config.simulation.token } : {})
      },
      timeout: 2000
    };

    const req = http.request(options, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode });
      });
    });

    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, error: "TIMEOUT" });
    });

    req.on("error", (err) => {
      resolve({ ok: false, error: err.message });
    });

    req.write(data);
    req.end();
  });
}

/**
 * Controller handling all Dashboard API endpoints.
 * Provides live telemetry, server status, and administrative controls.
 */
class DashboardController {
  /**
   * GET /api/dashboard/overview
   * Returns high-level load balancer health, totals, active servers, and avg latency.
   */
  getOverview(req, res) {
    try {
      const data = {
        ...metricsService.getOverview(serverPool),
        instance_id: config.instanceId,
        redis: redisClient.status(),
        rate_limit: rateLimiter.getSettings(),
        streams: streamRegistry.getStats(),
        persistence: controlPlane.status()
      };
      return successResponse(res, data, "Overview fetched successfully", 200);
    } catch (err) {
      return errorResponse(res, `Failed to fetch overview: ${err.message}`, 500);
    }
  }

  /**
   * GET /api/dashboard/servers
   * Returns list of all configured backend servers with live health, enabled flag, and individual counters.
   */
  getServers(req, res) {
    try {
      const data = metricsService.getServerStats(serverPool);
      return successResponse(res, data, "Servers fetched successfully", 200);
    } catch (err) {
      return errorResponse(res, `Failed to fetch servers: ${err.message}`, 500);
    }
  }

  /**
   * GET /api/dashboard/metrics
   * Returns performance percentiles, traffic distribution per server, and per-server stats.
   */
  getMetrics(req, res) {
    try {
      const data = metricsService.getMetrics(serverPool);
      return successResponse(res, data, "Metrics fetched successfully", 200);
    } catch (err) {
      return errorResponse(res, `Failed to fetch metrics: ${err.message}`, 500);
    }
  }

  /**
   * GET /api/dashboard/requests
   * Returns paginated recent request history with full pagination metadata.
   */
  getRequests(req, res) {
    try {
      const { page, limit, method, status, serverId, search } = req.query;

      // Validate 'page' parameter if provided
      if (page !== undefined) {
        const parsedPage = Number(page);
        if (!Number.isInteger(parsedPage) || parsedPage < 1) {
          return errorResponse(
            res,
            "Invalid query parameter 'page': must be a positive integer >= 1",
            400
          );
        }
      }

      // Validate 'limit' parameter if provided
      if (limit !== undefined) {
        const parsedLimit = Number(limit);
        if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
          return errorResponse(
            res,
            "Invalid query parameter 'limit': must be an integer between 1 and 100",
            400
          );
        }
      }

      const pageParam = page ? parseInt(page, 10) : 1;
      const limitParam = limit ? parseInt(limit, 10) : 20;

      const data = metricsService.getRecentRequests({
        page: pageParam,
        limit: limitParam,
        method: typeof method === "string" ? method.trim() : undefined,
        status: typeof status === "string" ? status.trim() : undefined,
        serverId: typeof serverId === "string" ? serverId.trim() : undefined,
        search: typeof search === "string" ? search.trim() : undefined
      });

      return successResponse(res, data, "Recent requests fetched successfully", 200);
    } catch (err) {
      return errorResponse(res, `Failed to fetch requests: ${err.message}`, 500);
    }
  }

  /**
   * POST /api/dashboard/servers/:serverId/enable
   * Manually enables a backend server in the server pool.
   */
  enableServer(req, res) {
    try {
      const { serverId } = req.params;

      if (!serverId || typeof serverId !== "string" || !serverId.trim()) {
        return errorResponse(res, "Server ID parameter is required", 400);
      }

      const server = serverPool.getServerById(serverId.trim());
      if (!server) {
        return errorResponse(res, `Server '${serverId}' not found`, 404);
      }

      const updated = serverPool.enableServer(serverId.trim());
      return successResponse(res, updated, `Server '${serverId}' enabled successfully`, 200);
    } catch (err) {
      return errorResponse(res, `Failed to enable server: ${err.message}`, 500);
    }
  }

  /**
   * POST /api/dashboard/servers/:serverId/disable
   * Manually disables a backend server in the server pool.
   */
  disableServer(req, res) {
    try {
      const { serverId } = req.params;

      if (!serverId || typeof serverId !== "string" || !serverId.trim()) {
        return errorResponse(res, "Server ID parameter is required", 400);
      }

      const server = serverPool.getServerById(serverId.trim());
      if (!server) {
        return errorResponse(res, `Server '${serverId}' not found`, 404);
      }

      const updated = serverPool.disableServer(serverId.trim());
      return successResponse(res, updated, `Server '${serverId}' disabled successfully`, 200);
    } catch (err) {
      return errorResponse(res, `Failed to disable server: ${err.message}`, 500);
    }
  }

  /**
   * POST /api/dashboard/servers
   * Dynamically adds a new backend server to the live server pool.
   * Hardened against SSRF vulnerabilities and invalid payloads.
   */
  async addServer(req, res) {
    try {
      const { server_id, name, host, port, enabled, weight } = req.body || {};

      // Validate server_id
      if (!server_id || typeof server_id !== "string" || !server_id.trim()) {
        return errorResponse(res, "Field 'server_id' is required and must be a non-empty string", 400);
      }
      const trimmedId = server_id.trim();
      if (trimmedId.length > 64) {
        return errorResponse(res, "Field 'server_id' cannot exceed 64 characters", 400);
      }
      if (!/^[a-zA-Z0-9_-]+$/.test(trimmedId)) {
        return errorResponse(
          res,
          "Field 'server_id' contains invalid characters. Use alphanumeric, hyphens or underscores",
          400
        );
      }

      // Validate name if provided
      let trimmedName = trimmedId;
      if (name !== undefined) {
        if (typeof name !== "string") {
          return errorResponse(res, "Field 'name' must be a string", 400);
        }
        trimmedName = name.trim();
        if (trimmedName.length > 100) {
          return errorResponse(res, "Field 'name' cannot exceed 100 characters", 400);
        }
        if (!trimmedName) {
          trimmedName = trimmedId;
        }
      }

      // Validate host with SSRF protection
      if (!host || typeof host !== "string" || !host.trim()) {
        return errorResponse(res, "Field 'host' is required and must be a valid hostname or IP", 400);
      }
      const trimmedHost = host.trim();
      const hostCheck = await validateBackendHost(trimmedHost);
      if (!hostCheck.valid) {
        return errorResponse(res, hostCheck.error || "Invalid host format", 400);
      }

      // Validate port
      const parsedPort = Number(port);
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        return errorResponse(res, "Field 'port' must be an integer between 1 and 65535", 400);
      }

      // Validate weight if provided
      let parsedWeight = 1;
      if (weight !== undefined) {
        parsedWeight = Number(weight);
        if (!Number.isInteger(parsedWeight) || parsedWeight < 1 || parsedWeight > 100) {
          return errorResponse(res, "Field 'weight' must be an integer between 1 and 100", 400);
        }
      }

      // Add to pool
      const newServer = serverPool.addServer({
        server_id: trimmedId,
        name: trimmedName,
        host: trimmedHost,
        port: parsedPort,
        enabled: enabled !== undefined ? Boolean(enabled) : true,
        weight: parsedWeight
      });

      // Immediately trigger initial health check probe
      healthChecker.checkServer(newServer).catch(() => {});

      return successResponse(res, newServer, `Server '${trimmedId}' added successfully`, 201);
    } catch (err) {
      const statusCode = err.message.includes("already exists") ? 409 : 400;
      return errorResponse(res, err.message, statusCode);
    }
  }

  /**
   * PUT /api/dashboard/servers/:serverId
   * Dynamically updates an existing backend server in the live server pool.
   * Hardened against SSRF vulnerabilities on host update.
   */
  async updateServer(req, res) {
    try {
      const { serverId } = req.params;
      if (!serverId || typeof serverId !== "string" || !serverId.trim()) {
        return errorResponse(res, "Server ID parameter is required", 400);
      }

      const trimmedId = serverId.trim();
      const existing = serverPool.getServerById(trimmedId);
      if (!existing) {
        return errorResponse(res, `Server '${trimmedId}' not found`, 404);
      }

      const { name, host, port, enabled, weight } = req.body || {};
      const updates = {};

      if (name !== undefined) {
        if (typeof name !== "string") {
          return errorResponse(res, "Field 'name' must be a string", 400);
        }
        const trimmedName = name.trim();
        if (trimmedName.length > 100) {
          return errorResponse(res, "Field 'name' cannot exceed 100 characters", 400);
        }
        updates.name = trimmedName;
      }

      if (host !== undefined) {
        if (typeof host !== "string" || !host.trim()) {
          return errorResponse(res, "Field 'host' must be a non-empty string", 400);
        }
        const trimmedHost = host.trim();
        const hostCheck = await validateBackendHost(trimmedHost);
        if (!hostCheck.valid) {
          return errorResponse(res, hostCheck.error || "Invalid host format", 400);
        }
        updates.host = trimmedHost;
      }

      if (port !== undefined) {
        const parsedPort = Number(port);
        if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
          return errorResponse(res, "Field 'port' must be an integer between 1 and 65535", 400);
        }
        updates.port = parsedPort;
      }

      if (enabled !== undefined) {
        updates.enabled = Boolean(enabled);
      }

      if (weight !== undefined) {
        const parsedWeight = Number(weight);
        if (!Number.isInteger(parsedWeight) || parsedWeight < 1 || parsedWeight > 100) {
          return errorResponse(res, "Field 'weight' must be an integer between 1 and 100", 400);
        }
        updates.weight = parsedWeight;
      }

      const updated = serverPool.updateServer(trimmedId, updates);

      // If host or port changed, probe health immediately
      if (updates.host !== undefined || updates.port !== undefined) {
        healthChecker.checkServer(updated).catch(() => {});
      }

      return successResponse(res, updated, `Server '${trimmedId}' updated successfully`, 200);
    } catch (err) {
      const statusCode = err.message.includes("already exists") ? 409 : 400;
      return errorResponse(res, err.message, statusCode);
    }
  }

  /**
   * DELETE /api/dashboard/servers/:serverId
   * Dynamically removes a backend server from the live server pool.
   * Protects against removing a server with active in-flight requests,
   * supporting graceful ?drainFirst=true option.
   */
  deleteServer(req, res) {
    try {
      const { serverId } = req.params;
      if (!serverId || typeof serverId !== "string" || !serverId.trim()) {
        return errorResponse(res, "Server ID parameter is required", 400);
      }

      const trimmedId = serverId.trim();
      const existing = serverPool.getServerById(trimmedId);
      if (!existing) {
        return errorResponse(res, `Server '${trimmedId}' not found`, 404);
      }

      const drainFirst = req.query.drainFirst === "true" || Boolean(req.body?.drainFirst);
      const result = serverPool.removeServer(trimmedId, { drainFirst });

      if (result.draining) {
        return successResponse(
          res,
          result,
          `Server '${trimmedId}' marked draining; will be removed when active requests reach 0`,
          202
        );
      }

      return successResponse(res, result, `Server '${trimmedId}' removed successfully`, 200);
    } catch (err) {
      const statusCode = err.code === "ACTIVE_REQUESTS" ? 409 : 500;
      return errorResponse(res, err.message, statusCode);
    }
  }

  /**
   * POST /api/dashboard/servers/:serverId/drain
   * Places a backend server into DRAINING state.
   */
  drainServer(req, res) {
    try {
      const { serverId } = req.params;
      if (!serverId || typeof serverId !== "string" || !serverId.trim()) {
        return errorResponse(res, "Server ID parameter is required", 400);
      }

      const trimmedId = serverId.trim();
      const server = serverPool.getServerById(trimmedId);
      if (!server) {
        return errorResponse(res, `Server '${trimmedId}' not found`, 404);
      }

      const updated = serverPool.drainServer(trimmedId);
      return successResponse(
        res,
        updated,
        `Server '${trimmedId}' marked DRAINING (${updated.activeRequests} active requests)`,
        200
      );
    } catch (err) {
      return errorResponse(res, `Failed to drain server: ${err.message}`, 500);
    }
  }

  /**
   * POST /api/dashboard/servers/:serverId/undrain
   * Cancels DRAINING state for a backend server.
   */
  undrainServer(req, res) {
    try {
      const { serverId } = req.params;
      if (!serverId || typeof serverId !== "string" || !serverId.trim()) {
        return errorResponse(res, "Server ID parameter is required", 400);
      }

      const trimmedId = serverId.trim();
      const server = serverPool.getServerById(trimmedId);
      if (!server) {
        return errorResponse(res, `Server '${trimmedId}' not found`, 404);
      }

      const updated = serverPool.undrainServer(trimmedId);
      return successResponse(
        res,
        updated,
        `Server '${trimmedId}' draining cancelled; restored to active rotation`,
        200
      );
    } catch (err) {
      return errorResponse(res, `Failed to undrain server: ${err.message}`, 500);
    }
  }

  /**
   * POST /api/dashboard/servers/:serverId/circuit-breaker/reset
   * Resets circuit breaker state to CLOSED.
   */
  resetCircuitBreaker(req, res) {
    try {
      const { serverId } = req.params;
      if (!serverId || typeof serverId !== "string" || !serverId.trim()) {
        return errorResponse(res, "Server ID parameter is required", 400);
      }

      const trimmedId = serverId.trim();
      const server = serverPool.getServerById(trimmedId);
      if (!server) {
        return errorResponse(res, `Server '${trimmedId}' not found`, 404);
      }

      const updated = serverPool.resetCircuitBreaker(trimmedId);
      return successResponse(
        res,
        {
          server_id: trimmedId,
          circuit_breaker: updated.circuitBreaker ? updated.circuitBreaker.getStatus() : null
        },
        `Circuit breaker for '${trimmedId}' reset to CLOSED`,
        200
      );
    } catch (err) {
      return errorResponse(res, `Failed to reset circuit breaker: ${err.message}`, 500);
    }
  }

  /**
   * POST /api/dashboard/servers/:serverId/simulation
   * Configures artificial response delay, failure simulation, or normal/recovery state.
   */
  async setServerSimulation(req, res) {
    if (!config.simulation.enabled) {
      return errorResponse(res, "Failure simulation is disabled (SIMULATION_ENABLED=false)", 403, {
        code: "SIMULATION_DISABLED"
      });
    }
    try {
      const { serverId } = req.params;
      if (!serverId || typeof serverId !== "string" || !serverId.trim()) {
        return errorResponse(res, "Server ID parameter is required", 400);
      }

      const trimmedId = serverId.trim();
      const server = serverPool.getServerById(trimmedId);
      if (!server) {
        return errorResponse(res, `Server '${trimmedId}' not found`, 404);
      }

      const { delay, failed, failure_status, failureStatus, failure_rate, failureRate, down, state } = req.body || {};
      const updates = {};

      // State keywords: "normal" resets everything (recovery); "failed" and "down" force them
      if (state === "normal") {
        Object.assign(updates, { delay: 0, failed: false, failure_rate: 0, down: false });
      } else if (state === "failed") {
        updates.failed = true;
      } else if (state === "down") {
        updates.down = true;
      } else if (state !== undefined) {
        return errorResponse(res, "Field 'state' must be one of: normal, failed, down", 400);
      }

      const rate = failure_rate !== undefined ? failure_rate : failureRate;
      if (rate !== undefined) {
        const parsedRate = Number(rate);
        if (!Number.isFinite(parsedRate) || parsedRate < 0 || parsedRate > 100) {
          return errorResponse(res, "Field 'failure_rate' must be a number between 0 and 100 (percent)", 400);
        }
        updates.failure_rate = parsedRate;
      }
      if (down !== undefined) updates.down = Boolean(down);

      if (delay !== undefined) {
        const parsedDelay = Number(delay);
        if (!Number.isInteger(parsedDelay) || parsedDelay < 0 || parsedDelay > 30000) {
          return errorResponse(
            res,
            "Field 'delay' must be an integer between 0 and 30000 ms",
            400
          );
        }
        updates.delay = parsedDelay;
      }

      if (failed !== undefined) {
        updates.failed = Boolean(failed);
      }

      const statusVal = failure_status !== undefined ? failure_status : failureStatus;
      if (statusVal !== undefined) {
        const parsedStatus = Number(statusVal);
        if (!Number.isInteger(parsedStatus) || parsedStatus < 400 || parsedStatus > 599) {
          return errorResponse(
            res,
            "Field 'failure_status' must be an integer HTTP status code between 400 and 599",
            400
          );
        }
        updates.failure_status = parsedStatus;
      }

      // Update in-memory serverPool state
      const updatedServer = serverPool.setServerSimulation(trimmedId, updates);

      // Forward to backend instance
      const sync = await syncBackendSimulation(server.host, server.port, {
        delay: updatedServer.simulation.delay,
        failed: updatedServer.simulation.failed,
        failure_status: updatedServer.simulation.failure_status,
        failure_rate: updatedServer.simulation.failure_rate,
        down: updatedServer.simulation.down
      });

      // If failure state changed, immediately probe health to synchronize health status
      if (updates.failed !== undefined || updates.down !== undefined) {
        await healthChecker.checkServer(server, { decisive: true });
      }

      return successResponse(
        res,
        {
          server_id: trimmedId,
          simulation: updatedServer.simulation,
          healthy: server.healthy,
          enabled: server.enabled,
          // Whether the backend accepted the change (it may be offline, disabled or reject the token)
          backend_synced: sync.ok,
          ...(sync.ok ? {} : { backend_error: sync.error || `HTTP ${sync.status}` })
        },
        `Simulation settings for server '${trimmedId}' updated successfully`,
        200
      );
    } catch (err) {
      return errorResponse(res, `Failed to configure simulation: ${err.message}`, 500);
    }
  }

  /**
   * GET /api/dashboard/servers/:serverId/simulation
   * Retrieves current simulation configuration for a backend server.
   */
  getServerSimulation(req, res) {
    try {
      const { serverId } = req.params;
      if (!serverId || typeof serverId !== "string" || !serverId.trim()) {
        return errorResponse(res, "Server ID parameter is required", 400);
      }

      const trimmedId = serverId.trim();
      const server = serverPool.getServerById(trimmedId);
      if (!server) {
        return errorResponse(res, `Server '${trimmedId}' not found`, 404);
      }

      return successResponse(
        res,
        {
          server_id: trimmedId,
          simulation_enabled: config.simulation.enabled,
          simulation: server.simulation || {
            delay: 0,
            failed: false,
            failure_status: 500,
            failure_rate: 0,
            down: false,
            state: "normal"
          }
        },
        `Simulation settings for '${trimmedId}' fetched successfully`,
        200
      );
    } catch (err) {
      return errorResponse(res, `Failed to fetch simulation: ${err.message}`, 500);
    }
  }

  /**
   * GET /api/dashboard/algorithm
   * Retrieves active load-balancing algorithm and supported algorithms list.
   */
  getAlgorithm(req, res) {
    try {
      const activeAlgorithm = strategyManager.getActiveAlgorithmId();
      const supportedAlgorithms = strategyManager.getSupportedAlgorithms();
      return successResponse(
        res,
        {
          activeAlgorithm,
          supportedAlgorithms
        },
        "Algorithm configuration retrieved successfully",
        200
      );
    } catch (err) {
      return errorResponse(res, `Failed to fetch algorithm configuration: ${err.message}`, 500);
    }
  }

  /**
   * POST /api/dashboard/algorithm
   * Switches the active load-balancing algorithm at runtime.
   */
  setAlgorithm(req, res) {
    try {
      const { algorithm } = req.body || {};
      if (!algorithm || typeof algorithm !== "string" || !algorithm.trim()) {
        return errorResponse(
          res,
          "Field 'algorithm' is required and must be a non-empty string",
          400
        );
      }

      const trimmedAlgorithm = algorithm.trim().toLowerCase();
      try {
        const strategy = strategyManager.setAlgorithm(trimmedAlgorithm);
        return successResponse(
          res,
          {
            activeAlgorithm: strategy.id,
            name: strategy.name,
            description: strategy.description
          },
          `Load-balancing algorithm switched to '${strategy.name}' successfully`,
          200
        );
      } catch (valErr) {
        return errorResponse(
          res,
          valErr.message || `Unsupported algorithm '${trimmedAlgorithm}'`,
          400
        );
      }
    } catch (err) {
      return errorResponse(res, `Failed to update algorithm: ${err.message}`, 500);
    }
  }
}

export const dashboardController = new DashboardController();
