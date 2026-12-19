import { config } from "../config/servers.js";
import { eventBus } from "../services/eventBus.js";
import { rateLimiter } from "../services/rateLimiter.js";
import { redisClient } from "../services/redisClient.js";
import { controlPlane } from "../services/controlPlane.js";
import { errorResponse, successResponse } from "../utils/response.js";

/**
 * Cluster-level endpoints: shared event feed, rate-limit policy and instance info.
 */
class ClusterController {
  /** GET /api/dashboard/events?limit=50&type=server */
  getEvents(req, res) {
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const type = typeof req.query.type === "string" && req.query.type.trim() ? req.query.type.trim() : undefined;
    return successResponse(res, eventBus.list({ limit, type }), "Events fetched successfully");
  }

  /** GET /api/dashboard/rate-limit */
  getRateLimit(req, res) {
    return successResponse(res, rateLimiter.getStatus(), "Rate limit policy fetched successfully");
  }

  /** PUT /api/dashboard/rate-limit { enabled?, capacity?, refillPerSecond? } */
  updateRateLimit(req, res) {
    try {
      const { enabled, capacity, refillPerSecond } = req.body || {};
      if (enabled === undefined && capacity === undefined && refillPerSecond === undefined) {
        return errorResponse(res, "Provide at least one of: enabled, capacity, refillPerSecond", 400);
      }
      rateLimiter.updateSettings({ enabled, capacity, refillPerSecond });
      return successResponse(res, rateLimiter.getStatus(), "Rate limit policy updated");
    } catch (err) {
      return errorResponse(res, err.message, 400);
    }
  }

  /** GET /api/dashboard/audit?limit=50&before=<id>&outcome=success|failed|denied&entity=server|group|rule|setting */
  async getAudit(req, res) {
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const before = req.query.before !== undefined ? Number(req.query.before) : undefined;
    if (before !== undefined && !Number.isInteger(before)) {
      return errorResponse(res, "Query parameter 'before' must be an integer audit id", 400);
    }
    const outcome = ["success", "failed", "denied"].includes(req.query.outcome) ? req.query.outcome : undefined;
    const entity = ["server", "group", "rule", "setting"].includes(req.query.entity) ? req.query.entity : undefined;
    const page = await controlPlane.listAudit({ limit, before, outcome, entity });
    return successResponse(res, page, "Audit log fetched successfully");
  }

  /** GET /api/dashboard/cluster — this instance and its shared-state dependencies */
  getCluster(req, res) {
    return successResponse(
      res,
      {
        instance_id: config.instanceId,
        redis: redisClient.status(),
        shared_state: redisClient.available,
        rate_limit_backend: redisClient.available ? "redis" : "memory",
        persistence: controlPlane.status(),
        uptime_seconds: Math.round(process.uptime())
      },
      "Cluster info fetched successfully"
    );
  }
}

export const clusterController = new ClusterController();
