import crypto from "node:crypto";
import { sessionAffinityManager } from "./sessionAffinity.js";
import { strategyManager } from "../strategies/strategyManager.js";

/**
 * RouteRuleEngine
 *
 * Implements Layer 7 application-layer routing decision logic:
 * 1. Path-based routing (safe prefix and exact matching).
 * 2. Header-based routing (case-insensitive header names, exact/prefix/regex values).
 * 3. Host-based routing (exact hostname and domain suffix matching).
 * 4. Priority-ordered evaluation (first matching rule wins).
 * 5. Target backend group resolution with graceful fallback.
 * 6. Integration with cryptographic session affinity.
 */
export class RouteRuleEngine {
  constructor() {
    /**
     * Named backend groups: groupName -> { name, description, serverIds: string[], fallbackGroup?: string }
     * @type {Map<string, Object>}
     */
    this.backendGroups = new Map();

    /**
     * Prioritized routing rules
     * @type {Array<Object>}
     */
    this.rules = [];

    // Initialize standard backend groups
    this.initDefaultGroups();

    // Initialize standard demonstration rules
    this.initDefaultRules();
  }

  /**
   * Initializes default backend groups.
   */
  initDefaultGroups() {
    this.backendGroups.set("default", {
      name: "default",
      description: "Default server pool (all active backend nodes)",
      serverIds: ["*"], // Wildcard represents entire cluster
      fallbackGroup: null
    });

    this.backendGroups.set("users", {
      name: "users",
      description: "User service backend cluster",
      serverIds: ["server-1", "server-2"],
      fallbackGroup: "default"
    });

    this.backendGroups.set("products", {
      name: "products",
      description: "Product catalog backend cluster",
      serverIds: ["server-2", "server-3"],
      fallbackGroup: "default"
    });

    this.backendGroups.set("stable", {
      name: "stable",
      description: "Stable release pool (baseline for canary rollouts)",
      serverIds: ["server-1", "server-2"],
      fallbackGroup: "default"
    });

    this.backendGroups.set("special", {
      name: "special",
      description: "Specialized service node cluster",
      serverIds: ["server-3"],
      fallbackGroup: "default"
    });
  }

  /**
   * Initializes default routing rules matching Step 4 specifications.
   */
  initDefaultRules() {
    this.rules = [
      {
        id: "rule-users-api",
        name: "Users API Route",
        priority: 10,
        enabled: true,
        type: "path",
        match: {
          path: "/api/users",
          matchType: "prefix"
        },
        targetGroup: "users",
        affinity: {
          enabled: true,
          cookieName: "LB_AFFINITY_USERS",
          ttlSeconds: 3600
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        id: "rule-products-api",
        name: "Products API Route",
        priority: 20,
        enabled: true,
        type: "path",
        match: {
          path: "/api/products",
          matchType: "prefix"
        },
        targetGroup: "products",
        affinity: {
          enabled: false,
          cookieName: "LB_AFFINITY",
          ttlSeconds: 3600
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        id: "rule-catalog-canary",
        name: "Categories Canary (90% stable / 10% special)",
        priority: 25,
        enabled: true,
        type: "path",
        match: {
          path: "/api/categories",
          matchType: "prefix"
        },
        targetGroup: "stable",
        affinity: {
          enabled: false,
          cookieName: "LB_AFFINITY",
          ttlSeconds: 3600
        },
        canary: { enabled: true, targetGroup: "special", weight: 10 },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        id: "rule-version-v2",
        name: "Header-Based v2 Routing",
        priority: 5, // version pinning takes precedence over path routing
        enabled: true,
        type: "header",
        match: {
          header: "x-version",
          value: "v2",
          matchType: "exact"
        },
        targetGroup: "special",
        affinity: {
          enabled: true,
          cookieName: "LB_AFFINITY_V2",
          ttlSeconds: 1800
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        id: "rule-host-api",
        name: "Host-Based API Routing",
        priority: 40,
        enabled: true,
        type: "host",
        match: {
          host: "api.internal.local",
          matchType: "exact"
        },
        targetGroup: "users",
        affinity: {
          enabled: false,
          cookieName: "LB_AFFINITY",
          ttlSeconds: 3600
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    ];

    for (const rule of this.rules) rule.canary = this.normalizeCanary(rule.canary);
    this.sortRules();
  }

  /**
   * Sorts rules by ascending priority (lower number = higher precedence).
   */
  /**
   * Normalises a rule's canary block. A canary diverts `weight`% of the traffic a rule
   * matches to another backend group (e.g. a new release), chosen per request.
   * @returns {{enabled: boolean, targetGroup: string|null, weight: number}}
   */
  normalizeCanary(canary) {
    if (!canary || typeof canary !== "object") return { enabled: false, targetGroup: null, weight: 0 };
    return {
      enabled: Boolean(canary.enabled),
      targetGroup: canary.targetGroup ? String(canary.targetGroup).trim().toLowerCase() : null,
      weight: Number(canary.weight ?? 0)
    };
  }

  sortRules() {
    this.rules.sort((a, b) => a.priority - b.priority);
  }

  // ===========================================================================
  // BACKEND GROUPS MANAGEMENT
  // ===========================================================================

  /**
   * Lists all configured backend groups.
   * @returns {Array<Object>}
   */
  getBackendGroups() {
    return Array.from(this.backendGroups.values());
  }

  /**
   * Retrieves a backend group by name.
   * @param {string} name
   * @returns {Object|null}
   */
  getBackendGroup(name) {
    if (!name) return null;
    return this.backendGroups.get(String(name).toLowerCase()) || null;
  }

  /**
   * Creates a new backend group.
   * @param {Object} group
   * @returns {Object}
   */
  createBackendGroup({ name, description = "", serverIds = [], fallbackGroup = "default" }) {
    if (!name || typeof name !== "string") {
      throw new Error("Group name must be a non-empty string");
    }

    const normalizedName = name.trim().toLowerCase();
    if (!/^[a-z0-9_-]+$/.test(normalizedName)) {
      throw new Error("Group name may only contain alphanumeric characters, hyphens, and underscores");
    }

    if (this.backendGroups.has(normalizedName)) {
      const err = new Error(`Backend group '${normalizedName}' already exists`);
      err.code = "GROUP_ALREADY_EXISTS";
      throw err;
    }

    if (!Array.isArray(serverIds)) {
      throw new Error("serverIds must be an array of server IDs");
    }

    const newGroup = {
      name: normalizedName,
      description: String(description || "").trim(),
      serverIds: serverIds.map((s) => String(s).trim()).filter(Boolean),
      fallbackGroup: fallbackGroup ? String(fallbackGroup).trim().toLowerCase() : null
    };

    this.backendGroups.set(normalizedName, newGroup);
    return { ...newGroup };
  }

  /**
   * Updates an existing backend group.
   * @param {string} name
   * @param {Object} updates
   * @returns {Object}
   */
  updateBackendGroup(name, updates = {}) {
    const normalizedName = String(name || "").trim().toLowerCase();
    const group = this.backendGroups.get(normalizedName);

    if (!group) {
      throw new Error(`Backend group '${normalizedName}' not found`);
    }

    if (updates.description !== undefined) {
      group.description = String(updates.description).trim();
    }

    if (updates.serverIds !== undefined) {
      if (!Array.isArray(updates.serverIds)) {
        throw new Error("serverIds must be an array of server IDs");
      }
      group.serverIds = updates.serverIds.map((s) => String(s).trim()).filter(Boolean);
    }

    if (updates.fallbackGroup !== undefined) {
      group.fallbackGroup = updates.fallbackGroup
        ? String(updates.fallbackGroup).trim().toLowerCase()
        : null;
    }

    return { ...group };
  }

  /**
   * Deletes a backend group.
   * Prevents deletion of the 'default' group and groups referenced by active rules.
   * @param {string} name
   * @returns {Object}
   */
  deleteBackendGroup(name) {
    const normalizedName = String(name || "").trim().toLowerCase();
    if (normalizedName === "default") {
      throw new Error("Cannot delete the protected 'default' backend group");
    }

    if (!this.backendGroups.has(normalizedName)) {
      throw new Error(`Backend group '${normalizedName}' not found`);
    }

    // Check if referenced by active routing rules
    const referencingRules = this.rules.filter(
      (r) =>
        r.targetGroup === normalizedName || (r.canary?.enabled && r.canary.targetGroup === normalizedName)
    );
    if (referencingRules.length > 0) {
      const ruleNames = referencingRules.map((r) => `'${r.name}'`).join(", ");
      const err = new Error(
        `Cannot delete group '${normalizedName}': it is referenced by active rule(s): ${ruleNames}`
      );
      err.code = "GROUP_REFERENCED";
      throw err;
    }

    const deleted = this.backendGroups.get(normalizedName);
    this.backendGroups.delete(normalizedName);
    return deleted;
  }

  // ===========================================================================
  // ROUTING RULES CRUD
  // ===========================================================================

  /**
   * Returns all routing rules sorted by priority ascending.
   * @returns {Array<Object>}
   */
  getRules() {
    return [...this.rules];
  }

  /**
   * Retrieves a routing rule by ID.
   * @param {string} id
   * @returns {Object|null}
   */
  getRuleById(id) {
    return this.rules.find((r) => r.id === id) || null;
  }

  /**
   * Validates rule parameters against schema and security policies.
   * @param {Object} ruleData
   */
  validateRuleData(ruleData) {
    if (!ruleData || typeof ruleData !== "object") {
      throw new Error("Rule configuration must be an object");
    }

    const { name, priority, type, match, targetGroup, affinity, canary } = ruleData;

    if (!name || typeof name !== "string" || !name.trim()) {
      throw new Error("Rule name is required");
    }
    // Names are shown in the dashboard and logs: printable text only, bounded length
    if (name.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(name)) {
      throw new Error("Rule name must be at most 100 printable characters");
    }
    // Rule ids are echoed in the x-matched-rule response header
    if (ruleData.id !== undefined && (typeof ruleData.id !== "string" || !/^[A-Za-z0-9_.-]{1,64}$/.test(ruleData.id.trim()))) {
      throw new Error("Rule id may only contain letters, digits, '.', '_' and '-' (max 64)");
    }

    const parsedPriority = parseInt(priority, 10);
    if (isNaN(parsedPriority) || parsedPriority < 1 || parsedPriority > 10000) {
      throw new Error("Priority must be an integer between 1 and 10000");
    }

    if (!["path", "header", "host"].includes(type)) {
      throw new Error("Rule type must be 'path', 'header', or 'host'");
    }

    if (!match || typeof match !== "object") {
      throw new Error("Match criteria object is required");
    }

    // Path validation
    if (type === "path") {
      if (!match.path || typeof match.path !== "string" || !match.path.startsWith("/")) {
        throw new Error("Path match criteria must be a valid path starting with '/'");
      }
      if (match.path.includes("..")) {
        throw new Error("Path traversal sequences ('..') are forbidden in routing rules");
      }
      if (!["prefix", "exact"].includes(match.matchType)) {
        throw new Error("Path matchType must be 'prefix' or 'exact'");
      }
    }

    // Header validation
    if (type === "header") {
      if (!match.header || typeof match.header !== "string") {
        throw new Error("Header name is required for header-based routing");
      }
      const headerName = match.header.trim();
      if (!/^[a-zA-Z0-9_-]+$/.test(headerName)) {
        throw new Error("Invalid HTTP header name token");
      }
      if (match.value === undefined || match.value === null) {
        throw new Error("Header value is required for header-based routing");
      }
      if (!["exact", "prefix", "regex"].includes(match.matchType)) {
        throw new Error("Header matchType must be 'exact', 'prefix', or 'regex'");
      }
      if (match.matchType === "regex") {
        if (typeof match.value !== "string" || match.value.length > 100) {
          throw new Error("Regex patterns must not exceed 100 characters");
        }
        try {
          new RegExp(match.value);
        } catch {
          throw new Error("Malformed regular expression pattern");
        }
      }
    }

    // Host validation
    if (type === "host") {
      if (!match.host || typeof match.host !== "string" || !match.host.trim()) {
        throw new Error("Host value is required for host-based routing");
      }
      if (!["exact", "suffix"].includes(match.matchType)) {
        throw new Error("Host matchType must be 'exact' or 'suffix'");
      }
    }

    // Target group validation
    if (!targetGroup || typeof targetGroup !== "string") {
      throw new Error("Target backend group is required");
    }
    const normalizedGroup = targetGroup.trim().toLowerCase();
    if (!this.backendGroups.has(normalizedGroup)) {
      throw new Error(`Target backend group '${normalizedGroup}' does not exist`);
    }

    // Affinity validation
    if (affinity && typeof affinity === "object") {
      if (affinity.cookieName !== undefined) {
        if (!/^[a-zA-Z0-9_-]+$/.test(String(affinity.cookieName).trim())) {
          throw new Error("Affinity cookieName may only contain alphanumeric characters, hyphens, and underscores");
        }
      }
      if (affinity.ttlSeconds !== undefined) {
        const parsedTtl = parseInt(affinity.ttlSeconds, 10);
        if (isNaN(parsedTtl) || parsedTtl < 1 || parsedTtl > 86400 * 30) {
          throw new Error("Affinity ttlSeconds must be between 1 and 2,592,000 (30 days)");
        }
      }
    }

    // Canary validation
    if (canary !== undefined && canary !== null) {
      if (typeof canary !== "object") throw new Error("Canary must be an object");
      const c = this.normalizeCanary(canary);
      if (!Number.isFinite(c.weight) || c.weight < 0 || c.weight > 100) {
        throw new Error("Canary weight must be a number between 0 and 100");
      }
      // A disabled canary may keep a remembered group; only an enabled one must be valid
      if (c.enabled) {
        if (!c.targetGroup) throw new Error("Canary targetGroup is required when canary is enabled");
        if (!this.backendGroups.has(c.targetGroup)) {
          throw new Error(`Canary backend group '${c.targetGroup}' does not exist`);
        }
        if (c.targetGroup === normalizedGroup) {
          throw new Error("Canary targetGroup must differ from the rule's targetGroup");
        }
      }
    }
  }

  /**
   * Checks for potential rule priority collisions or identical matching criteria.
   * @param {Object} ruleData
   * @param {string} [excludeId]
   * @returns {Array<string>} warnings
   */
  checkConflicts(ruleData, excludeId = null) {
    const warnings = [];
    const priority = parseInt(ruleData.priority, 10);

    const samePriority = this.rules.find(
      (r) => r.id !== excludeId && r.priority === priority
    );
    if (samePriority) {
      warnings.push(
        `Priority ${priority} is already used by rule '${samePriority.name}'. Re-order to ensure deterministic evaluation.`
      );
    }

    const sameCriteria = this.rules.find((r) => {
      if (r.id === excludeId || r.type !== ruleData.type) return false;
      if (ruleData.type === "path") {
        return (
          r.match.path === ruleData.match.path &&
          r.match.matchType === ruleData.match.matchType
        );
      }
      if (ruleData.type === "header") {
        return (
          r.match.header.toLowerCase() === ruleData.match.header.toLowerCase() &&
          r.match.value === ruleData.match.value &&
          r.match.matchType === ruleData.match.matchType
        );
      }
      if (ruleData.type === "host") {
        return (
          r.match.host.toLowerCase() === ruleData.match.host.toLowerCase() &&
          r.match.matchType === ruleData.match.matchType
        );
      }
      return false;
    });

    if (sameCriteria) {
      warnings.push(
        `Identical match criteria exists in rule '${sameCriteria.name}' (priority ${sameCriteria.priority}). Only the higher priority rule will execute.`
      );
    }

    return warnings;
  }

  /**
   * Creates a new routing rule.
   * @param {Object} ruleData
   * @returns {Object}
   */
  createRule(ruleData) {
    this.validateRuleData(ruleData);

    const id = ruleData.id && typeof ruleData.id === "string"
      ? ruleData.id.trim()
      : `rule-${crypto.randomBytes(4).toString("hex")}`;

    if (this.rules.some((r) => r.id === id)) {
      const err = new Error(`Routing rule with ID '${id}' already exists`);
      err.code = "RULE_ALREADY_EXISTS";
      throw err;
    }

    const newRule = {
      id,
      name: ruleData.name.trim(),
      priority: parseInt(ruleData.priority, 10),
      enabled: ruleData.enabled !== undefined ? Boolean(ruleData.enabled) : true,
      type: ruleData.type,
      match: {
        ...ruleData.match,
        path: ruleData.match.path ? ruleData.match.path.trim() : undefined,
        header: ruleData.match.header ? ruleData.match.header.trim().toLowerCase() : undefined,
        host: ruleData.match.host ? ruleData.match.host.trim().toLowerCase() : undefined
      },
      targetGroup: ruleData.targetGroup.trim().toLowerCase(),
      affinity: {
        enabled: Boolean(ruleData.affinity?.enabled),
        cookieName: ruleData.affinity?.cookieName ? String(ruleData.affinity.cookieName).trim() : "LB_AFFINITY",
        ttlSeconds: parseInt(ruleData.affinity?.ttlSeconds, 10) || 3600
      },
      canary: this.normalizeCanary(ruleData.canary),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    this.rules.push(newRule);
    this.sortRules();
    return { ...newRule };
  }

  /**
   * Updates an existing routing rule.
   * @param {string} id
   * @param {Object} updates
   * @returns {Object}
   */
  updateRule(id, updates = {}) {
    const index = this.rules.findIndex((r) => r.id === id);
    if (index === -1) {
      throw new Error(`Routing rule '${id}' not found`);
    }

    const current = this.rules[index];
    const merged = {
      ...current,
      ...updates,
      match: { ...current.match, ...(updates.match || {}) },
      affinity: { ...current.affinity, ...(updates.affinity || {}) },
      // Partial updates keep the existing canary unless one is supplied
      canary: updates.canary === null ? null : { ...(current.canary || {}), ...(updates.canary || {}) }
    };

    this.validateRuleData(merged);

    current.name = merged.name.trim();
    current.priority = parseInt(merged.priority, 10);
    current.enabled = Boolean(merged.enabled);
    current.type = merged.type;
    current.match = {
      ...merged.match,
      path: merged.match.path ? merged.match.path.trim() : undefined,
      header: merged.match.header ? merged.match.header.trim().toLowerCase() : undefined,
      host: merged.match.host ? merged.match.host.trim().toLowerCase() : undefined
    };
    current.targetGroup = merged.targetGroup.trim().toLowerCase();
    current.affinity = {
      enabled: Boolean(merged.affinity?.enabled),
      cookieName: merged.affinity?.cookieName ? String(merged.affinity.cookieName).trim() : "LB_AFFINITY",
      ttlSeconds: parseInt(merged.affinity?.ttlSeconds, 10) || 3600
    };
    current.canary = this.normalizeCanary(merged.canary);
    current.updatedAt = new Date().toISOString();

    this.sortRules();
    return { ...current };
  }

  /**
   * Deletes a routing rule by ID.
   * @param {string} id
   * @returns {Object}
   */
  deleteRule(id) {
    const index = this.rules.findIndex((r) => r.id === id);
    if (index === -1) {
      throw new Error(`Routing rule '${id}' not found`);
    }

    const [deleted] = this.rules.splice(index, 1);
    return deleted;
  }

  // ===========================================================================
  // MATCHING & ROUTING PIPELINE
  // ===========================================================================

  /**
   * Evaluates if a given HTTP request matches a specific routing rule.
   *
   * @param {Object} rule
   * @param {Object} req - Incoming HTTP request (or test mock object)
   * @returns {boolean}
   */
  matchesRule(rule, req) {
    if (!rule.enabled) return false;

    // 1. Path-Based Matching
    if (rule.type === "path") {
      const fullUrl = req.originalUrl || req.url || "/";
      const pathname = fullUrl.split("?")[0] || "/";
      const targetPath = rule.match.path;

      if (rule.match.matchType === "exact") {
        return (
          pathname === targetPath ||
          (targetPath !== "/" && pathname === targetPath + "/") ||
          (targetPath === "/" && pathname === "")
        );
      }

      if (rule.match.matchType === "prefix") {
        if (targetPath === "/") return true;
        // Strict boundary check: '/api/users' matches '/api/users' and '/api/users/123',
        // but does NOT match '/api/users-evil'
        return (
          pathname === targetPath ||
          pathname.startsWith(targetPath.endsWith("/") ? targetPath : `${targetPath}/`)
        );
      }

      return false;
    }

    // 2. Header-Based Matching
    if (rule.type === "header") {
      const headerName = rule.match.header.toLowerCase();
      let rawHeader = req.headers?.[headerName];

      // Handle mock requests or non-normalized header dictionaries
      if (rawHeader === undefined && req.headers && typeof req.headers === "object") {
        const matchingKey = Object.keys(req.headers).find((k) => k.toLowerCase() === headerName);
        if (matchingKey) rawHeader = req.headers[matchingKey];
      }

      if (rawHeader === undefined || rawHeader === null) return false;

      const headerVal = String(rawHeader).trim();
      const expectedVal = String(rule.match.value);

      if (rule.match.matchType === "exact") {
        return headerVal.toLowerCase() === expectedVal.toLowerCase();
      }

      if (rule.match.matchType === "prefix") {
        return headerVal.toLowerCase().startsWith(expectedVal.toLowerCase());
      }

      if (rule.match.matchType === "regex") {
        try {
          const re = new RegExp(expectedVal, "i");
          return re.test(headerVal);
        } catch {
          return false;
        }
      }

      return false;
    }

    // 3. Host-Based Matching
    if (rule.type === "host") {
      const rawHost = req.headers?.["host"] || req.headers?.["Host"] || "";
      if (!rawHost) return false;

      // Strip port if present (e.g., 'localhost:9000' -> 'localhost')
      const hostOnly = rawHost.split(":")[0].toLowerCase().trim();
      const expectedHost = rule.match.host.toLowerCase().trim();

      if (rule.match.matchType === "exact") {
        return hostOnly === expectedHost;
      }

      if (rule.match.matchType === "suffix") {
        return hostOnly === expectedHost || hostOnly.endsWith(`.${expectedHost}`);
      }

      return false;
    }

    return false;
  }

  /**
   * Resolves the target backend group and session affinity for an incoming request.
   *
   * @param {Object} req - Incoming HTTP request
   * @param {Object} serverPool - Master ServerPool instance
   * @param {Object} [context] - Strategy context (clientIp, excludeServerIds, etc.)
   * @returns {{
   *   backend: Object|null,
   *   matchedRule: Object|null,
   *   targetGroup: string,
   *   fromAffinity: boolean,
   *   affinityStatus: string,
   *   cookieToSet: { name: string, value: string, header: string }|null
   * }}
   */
  resolveRoute(req, serverPool, context = {}) {
    // 1. Evaluate rules in priority order
    let matchedRule = null;
    for (const rule of this.rules) {
      if (this.matchesRule(rule, req)) {
        matchedRule = rule;
        break;
      }
    }

    let targetGroupName = matchedRule ? matchedRule.targetGroup : "default";
    const affinityConfig = matchedRule?.affinity || { enabled: false };

    // 2. Resolve eligible servers for the target group (with its fallback chain)
    const resolveGroupServers = (name) => {
      const group = this.getBackendGroup(name) || this.getBackendGroup("default");
      let servers = this.getEligibleServersForGroup(group, serverPool, context);
      if (servers.length === 0 && group?.fallbackGroup) {
        const fallbackGroup = this.getBackendGroup(group.fallbackGroup);
        if (fallbackGroup && fallbackGroup.name !== group.name) {
          servers = this.getEligibleServersForGroup(fallbackGroup, serverPool, context);
        }
      }
      return servers;
    };
    const primaryServers = resolveGroupServers(targetGroupName);
    let eligibleServers = primaryServers;

    // 2b. Canary split: divert weight% of matching requests (per request, not per client)
    let canary;
    let canaryServers = [];
    const canaryConfig = matchedRule?.canary;
    if (canaryConfig?.enabled && canaryConfig.targetGroup && canaryConfig.weight > 0) {
      const canaryGroup = this.getBackendGroup(canaryConfig.targetGroup);
      canaryServers = canaryGroup ? this.getEligibleServersForGroup(canaryGroup, serverPool, context) : [];
      const roll = context.canaryRoll ?? Math.random() * 100;
      if (roll < canaryConfig.weight && canaryServers.length > 0) {
        targetGroupName = canaryConfig.targetGroup;
        eligibleServers = canaryServers;
        canary = "true";
      } else {
        // Not selected, or no healthy canary servers: stay on the stable group
        canary = "false";
      }
    }

    // 3. Handle Session Affinity if enabled
    let selectedBackend = null;
    let fromAffinity = false;
    let affinityStatus = "disabled";
    let cookieToSet = null;

    if (affinityConfig.enabled && eligibleServers.length > 0) {
      const cookieName = affinityConfig.cookieName || "LB_AFFINITY";
      const cookieHeader = req.headers?.cookie;
      const validation = sessionAffinityManager.validateCookie(
        cookieHeader,
        cookieName,
        affinityConfig.ttlSeconds
      );

      if (validation.valid && validation.serverId) {
        // Verify that the assigned server is currently eligible (healthy, enabled, in-group, etc.)
        let assignedServer = sessionAffinityManager.resolveEligibleServer(
          validation.serverId,
          eligibleServers
        );
        // A sticky client stays on its server even if this request rolled the other
        // side of a canary split (a valid affinity cookie wins over the canary roll).
        if (!assignedServer && canary !== undefined) {
          const otherSide = canary === "true" ? primaryServers : canaryServers;
          assignedServer = sessionAffinityManager.resolveEligibleServer(validation.serverId, otherSide);
          if (assignedServer) {
            canary = canary === "true" ? "false" : "true";
            targetGroupName = canary === "true" ? canaryConfig.targetGroup : matchedRule.targetGroup;
          }
        }

        if (assignedServer) {
          selectedBackend = assignedServer;
          fromAffinity = true;
          affinityStatus = "hit";
        } else {
          // Backend is down, disabled, draining, circuit open, or not in group -> Fallback!
          affinityStatus = "fallback";
        }
      } else {
        affinityStatus = validation.reason === "COOKIE_NOT_PRESENT" ? "new" : "invalid";
      }
    }

    // 4. Algorithm Selection (if not resolved via sticky affinity)
    if (!selectedBackend && eligibleServers.length > 0) {
      // Build a lightweight pool proxy for strategy selection restricted to this group
      const groupPoolProxy = {
        getEligibleServers: () => eligibleServers,
        getAllServers: () => serverPool.getAllServers()
      };

      selectedBackend = strategyManager.selectNextServer(groupPoolProxy, {
        ...context,
        clientIp: context.clientIp || req.socket?.remoteAddress || req.ip,
        url: req.originalUrl || req.url,
        method: req.method,
        headers: req.headers
      });
    }

    // 5. Issue or re-attach signed affinity cookie if affinity is enabled
    if (affinityConfig.enabled && selectedBackend) {
      const cookieName = affinityConfig.cookieName || "LB_AFFINITY";
      const cookieValue = sessionAffinityManager.generateCookieValue(
        selectedBackend.server_id,
        affinityConfig.ttlSeconds
      );
      const headerString = sessionAffinityManager.buildSetCookieHeader(
        cookieName,
        cookieValue,
        affinityConfig.ttlSeconds
      );

      cookieToSet = {
        name: cookieName,
        value: cookieValue,
        header: headerString
      };
    }

    return {
      backend: selectedBackend,
      matchedRule,
      targetGroup: targetGroupName,
      fromAffinity,
      affinityStatus,
      cookieToSet,
      canary
    };
  }

  /**
   * Filters the pool's eligible servers to only those mapped to a specific backend group.
   *
   * @param {Object} group
   * @param {Object} serverPool
   * @param {Object} context
   * @returns {Array<Object>}
   */
  getEligibleServersForGroup(group, serverPool, context = {}) {
    const allEligible = serverPool.getEligibleServers(context);
    if (!group) return allEligible;

    // Wildcard represents entire cluster
    if (group.serverIds.includes("*")) {
      return allEligible;
    }

    const groupServerSet = new Set(group.serverIds);
    return allEligible.filter((s) => groupServerSet.has(s.server_id));
  }
}

export const routeRuleEngine = new RouteRuleEngine();
