import { routeRuleEngine } from "../routing/routeRuleEngine.js";
import { serverPool } from "../core/serverPool.js";
import { successResponse, errorResponse } from "../utils/response.js";

/**
 * RoutingController
 *
 * REST API handlers for managing application-layer routing rules,
 * backend server groups, priority ordering, and sticky session affinity.
 */
export const routingController = {
  /**
   * GET /api/dashboard/routes
   * Lists all routing rules sorted by priority, along with available backend groups.
   */
  getRules(req, res) {
    try {
      const rules = routeRuleEngine.getRules();
      const groups = routeRuleEngine.getBackendGroups();

      return successResponse(
        res,
        {
          rules,
          totalRules: rules.length,
          activeRules: rules.filter((r) => r.enabled).length,
          backendGroups: groups
        },
        "Routing rules fetched successfully",
        200
      );
    } catch (err) {
      return errorResponse(res, `Failed to fetch routing rules: ${err.message}`, 500);
    }
  },

  /**
   * GET /api/dashboard/routes/:id
   * Retrieves a single routing rule by ID.
   */
  getRuleById(req, res) {
    try {
      const { id } = req.params;
      const rule = routeRuleEngine.getRuleById(id);

      if (!rule) {
        return errorResponse(res, `Routing rule '${id}' not found`, 404);
      }

      return successResponse(res, rule, "Routing rule fetched successfully", 200);
    } catch (err) {
      return errorResponse(res, `Failed to fetch rule: ${err.message}`, 500);
    }
  },

  /**
   * POST /api/dashboard/routes
   * Creates a new validated routing rule.
   */
  createRule(req, res) {
    try {
      const ruleData = req.body || {};
      const warnings = routeRuleEngine.checkConflicts(ruleData);
      const newRule = routeRuleEngine.createRule(ruleData);

      return successResponse(
        res,
        {
          rule: newRule,
          warnings
        },
        "Routing rule created successfully",
        201
      );
    } catch (err) {
      const statusCode = err.code === "RULE_ALREADY_EXISTS" ? 409 : 400;
      return errorResponse(res, err.message, statusCode);
    }
  },

  /**
   * PUT /api/dashboard/routes/:id
   * Updates an existing routing rule.
   */
  updateRule(req, res) {
    try {
      const { id } = req.params;
      const updates = req.body || {};
      const warnings = routeRuleEngine.checkConflicts(updates, id);
      const updatedRule = routeRuleEngine.updateRule(id, updates);

      return successResponse(
        res,
        {
          rule: updatedRule,
          warnings
        },
        `Routing rule '${id}' updated successfully`,
        200
      );
    } catch (err) {
      const statusCode = err.message.includes("not found") ? 404 : 400;
      return errorResponse(res, err.message, statusCode);
    }
  },

  /**
   * DELETE /api/dashboard/routes/:id
   * Deletes a routing rule.
   */
  deleteRule(req, res) {
    try {
      const { id } = req.params;
      const deletedRule = routeRuleEngine.deleteRule(id);

      return successResponse(
        res,
        deletedRule,
        `Routing rule '${id}' deleted successfully`,
        200
      );
    } catch (err) {
      const statusCode = err.message.includes("not found") ? 404 : 500;
      return errorResponse(res, err.message, statusCode);
    }
  },

  /**
   * POST /api/dashboard/routes/reorder
   * Re-orders rule priorities in batch based on an ordered array of rule IDs.
   */
  reorderRules(req, res) {
    try {
      const { ruleIds } = req.body || {};
      if (!Array.isArray(ruleIds) || ruleIds.length === 0) {
        return errorResponse(res, "ruleIds must be a non-empty array of rule IDs", 400);
      }

      ruleIds.forEach((id, index) => {
        const priority = (index + 1) * 10;
        try {
          routeRuleEngine.updateRule(id, { priority });
        } catch {
          // Ignore missing rules in reorder array
        }
      });

      const updatedRules = routeRuleEngine.getRules();
      return successResponse(
        res,
        updatedRules,
        "Routing rules reordered successfully",
        200
      );
    } catch (err) {
      return errorResponse(res, `Failed to reorder rules: ${err.message}`, 500);
    }
  },

  /**
   * GET /api/dashboard/backend-groups
   * Lists all backend groups with real-time server health and status breakdown.
   */
  getBackendGroups(req, res) {
    try {
      const groups = routeRuleEngine.getBackendGroups();
      const allServers = serverPool.getAllServers();

      const groupsWithStatus = groups.map((g) => {
        const matchingServers = g.serverIds.includes("*")
          ? allServers
          : allServers.filter((s) => g.serverIds.includes(s.server_id));

        // Server ids referenced by the group that are not registered in the pool.
        // A group with only missing members silently falls back, so surface it explicitly.
        const knownIds = new Set(allServers.map((s) => s.server_id));
        const missingServerIds = g.serverIds.filter((id) => id !== "*" && !knownIds.has(id));

        return {
          ...g,
          missingServerIds,
          totalServers: matchingServers.length,
          healthyServers: matchingServers.filter((s) => s.healthy).length,
          activeServers: matchingServers.filter(
            (s) => s.healthy && s.enabled && !s.draining && s.circuitBreaker?.state !== "OPEN"
          ).length,
          servers: matchingServers.map((s) => ({
            server_id: s.server_id,
            host: s.host,
            port: s.port,
            healthy: s.healthy,
            enabled: s.enabled,
            draining: s.draining,
            circuitState: s.circuitBreaker?.state || "CLOSED"
          }))
        };
      });

      return successResponse(
        res,
        groupsWithStatus,
        "Backend groups fetched successfully",
        200
      );
    } catch (err) {
      return errorResponse(res, `Failed to fetch backend groups: ${err.message}`, 500);
    }
  },

  /**
   * POST /api/dashboard/backend-groups
   * Creates a new backend group.
   */
  createBackendGroup(req, res) {
    try {
      const groupData = req.body || {};
      const newGroup = routeRuleEngine.createBackendGroup(groupData);

      return successResponse(
        res,
        newGroup,
        `Backend group '${newGroup.name}' created successfully`,
        201
      );
    } catch (err) {
      const statusCode = err.code === "GROUP_ALREADY_EXISTS" ? 409 : 400;
      return errorResponse(res, err.message, statusCode);
    }
  },

  /**
   * PUT /api/dashboard/backend-groups/:name
   * Updates an existing backend group.
   */
  updateBackendGroup(req, res) {
    try {
      const { name } = req.params;
      const updates = req.body || {};
      const updatedGroup = routeRuleEngine.updateBackendGroup(name, updates);

      return successResponse(
        res,
        updatedGroup,
        `Backend group '${name}' updated successfully`,
        200
      );
    } catch (err) {
      const statusCode = err.message.includes("not found") ? 404 : 400;
      return errorResponse(res, err.message, statusCode);
    }
  },

  /**
   * DELETE /api/dashboard/backend-groups/:name
   * Deletes a backend group if not referenced by active rules.
   */
  deleteBackendGroup(req, res) {
    try {
      const { name } = req.params;
      const deletedGroup = routeRuleEngine.deleteBackendGroup(name);

      return successResponse(
        res,
        deletedGroup,
        `Backend group '${name}' deleted successfully`,
        200
      );
    } catch (err) {
      const statusCode = err.code === "GROUP_REFERENCED"
        ? 409
        : err.message.includes("not found")
          ? 404
          : 400;
      return errorResponse(res, err.message, statusCode);
    }
  }
};
