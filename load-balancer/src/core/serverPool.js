import { config } from "../config/servers.js";
import { CircuitBreaker } from "./circuitBreaker.js";
import { eventBus } from "../services/eventBus.js";

/** Circuit breaker whose transitions are published as cluster events. */
function createBreaker(serverId) {
  return new CircuitBreaker({
    ...config.circuitBreaker,
    onStateChange: (from, to) =>
      eventBus.emit(
        "circuit.state",
        `Circuit for ${serverId}: ${from} → ${to}`,
        { server_id: serverId, from, to },
        to === "OPEN" ? "error" : to === "CLOSED" ? "success" : "warning"
      )
  });
}

/**
 * ServerPool maintains the in-memory state of all configured backend servers.
 * It serves as the single source of truth for server availability,
 * keeping health status and manual enabled/disabled status completely distinct.
 */
class ServerPool {
  constructor(initialServers = config.servers) {
    this.listeners = new Set();
    this.servers = initialServers.map((s) => ({
      server_id: s.id,
      name: s.name || s.id,
      host: s.host,
      port: s.port,
      url: `http://${s.host}:${s.port}`,
      healthy: true, // Default to true until the first health check confirms status
      enabled: true,
      weight: s.weight || 1,
      activeRequests: 0,
      simulation: {
        delay: 0,
        failed: false,
        failure_status: 500,
        state: "normal"
      },
      circuitBreaker: createBreaker(s.id),
      draining: false,
      drainingStartedAt: null,
      pendingRemoval: false,
      lastHealthCheck: null,
      lastProbe: null,
      lastFailure: null,
      consecutiveFailures: 0,
      consecutiveSuccesses: 0
    }));
  }

  /**
   * Adds a listener callback invoked whenever the pool membership or state changes.
   * @param {Function} callback
   */
  addListener(callback) {
    if (typeof callback === "function") {
      this.listeners.add(callback);
    }
  }

  /**
   * Removes a listener callback.
   * @param {Function} callback
   */
  removeListener(callback) {
    this.listeners.delete(callback);
  }

  /**
   * Notifies registered listeners of pool changes.
   */
  notifyListeners() {
    for (const callback of this.listeners) {
      try {
        callback();
      } catch (err) {
        console.error("[ServerPool] Error in pool change listener:", err);
      }
    }
  }

  /**
   * Returns a shallow copy list of all configured backend servers.
   */
  getAllServers() {
    return this.servers.map((s) => ({ ...s }));
  }

  /**
   * Find a server by its unique server_id.
   * @param {string} serverId
   */
  getServerById(serverId) {
    return this.servers.find((s) => s.server_id === serverId) || null;
  }

  /**
   * Find a server by host and port.
   * @param {string} host
   * @param {number} port
   */
  getServerByHostPort(host, port) {
    return (
      this.servers.find(
        (s) => s.host.toLowerCase() === host.toLowerCase() && s.port === Number(port)
      ) || null
    );
  }

  /**
   * Dynamically adds a new server to the pool.
   * @param {Object} serverConfig
   * @param {string} serverConfig.server_id
   * @param {string} [serverConfig.name]
   * @param {string} serverConfig.host
   * @param {number} serverConfig.port
   * @param {boolean} [serverConfig.enabled=true]
   * @param {number} [serverConfig.weight=1]
   */
  addServer({ server_id, name, host, port, enabled = true, weight = 1 }) {
    if (this.getServerById(server_id)) {
      throw new Error(`Server with ID '${server_id}' already exists`);
    }

    if (this.getServerByHostPort(host, port)) {
      throw new Error(`Server at '${host}:${port}' already exists in pool`);
    }

    const newServer = {
      server_id,
      name: name || server_id,
      host,
      port: Number(port),
      url: `http://${host}:${port}`,
      healthy: true, // Will be probed immediately by health checker
      enabled: Boolean(enabled),
      weight: Math.max(1, parseInt(weight, 10) || 1),
      activeRequests: 0,
      simulation: {
        delay: 0,
        failed: false,
        failure_status: 500,
        state: "normal"
      },
      circuitBreaker: createBreaker(server_id),
      draining: false,
      drainingStartedAt: null,
      pendingRemoval: false,
      lastHealthCheck: null,
      lastProbe: null,
      lastFailure: null,
      consecutiveFailures: 0,
      consecutiveSuccesses: 0
    };

    this.servers.push(newServer);
    console.log(`[ServerPool] Added new server '${server_id}' (${host}:${port}) to pool.`);
    eventBus.emit("server.added", `Server ${server_id} added (${host}:${port})`, { server_id, host, port: Number(port) }, "success");
    this.notifyListeners();
    return { ...newServer };
  }

  /**
   * Dynamically updates an existing server configuration.
   * @param {string} serverId
   * @param {Object} updates
   */
  updateServer(serverId, updates = {}) {
    const server = this.servers.find((s) => s.server_id === serverId);
    if (!server) {
      throw new Error(`Server '${serverId}' not found`);
    }

    const targetHost = updates.host !== undefined ? updates.host.trim() : server.host;
    const targetPort = updates.port !== undefined ? Number(updates.port) : server.port;

    // Check for host:port collision with other servers
    const existing = this.getServerByHostPort(targetHost, targetPort);
    if (existing && existing.server_id !== serverId) {
      throw new Error(`Server at '${targetHost}:${targetPort}' already exists in pool`);
    }

    if (updates.name !== undefined) {
      server.name = updates.name.trim() || server.server_id;
    }
    if (updates.host !== undefined) {
      server.host = targetHost;
    }
    if (updates.port !== undefined) {
      server.port = targetPort;
    }
    if (updates.enabled !== undefined) {
      server.enabled = Boolean(updates.enabled);
    }
    if (updates.weight !== undefined) {
      server.weight = Math.max(1, parseInt(updates.weight, 10) || 1);
    }

    server.url = `http://${server.host}:${server.port}`;
    console.log(`[ServerPool] Updated server '${serverId}'.`);
    this.notifyListeners();
    return { ...server };
  }


  /**
   * Updates behavior simulation parameters for a backend server.
   * @param {string} serverId
   * @param {Object} simulationUpdates
   */
  setServerSimulation(serverId, simulationUpdates = {}) {
    const server = this.servers.find((s) => s.server_id === serverId);
    if (!server) {
      throw new Error(`Server '${serverId}' not found`);
    }

    const sim = (server.simulation = {
      delay: 0,
      failed: false,
      failure_status: 500,
      failure_rate: 0,
      down: false,
      ...server.simulation
    });
    const u = simulationUpdates;
    if (u.delay !== undefined) sim.delay = Math.max(0, parseInt(u.delay, 10) || 0);
    if (u.failed !== undefined) sim.failed = Boolean(u.failed);
    if (u.failure_status !== undefined) sim.failure_status = parseInt(u.failure_status, 10) || 500;
    if (u.failure_rate !== undefined) sim.failure_rate = Math.min(100, Math.max(0, Number(u.failure_rate) || 0));
    if (u.down !== undefined) sim.down = Boolean(u.down);
    sim.state = sim.down ? "down" : sim.failed ? "failed" : sim.failure_rate > 0 ? "flaky" : sim.delay > 0 ? "slow" : "normal";

    return { ...server };
  }

  /**
   * Tracks in-flight active request.
   * @param {string} serverId
   */
  incrementActiveRequests(serverId) {
    const server = this.servers.find((s) => s.server_id === serverId);
    if (server) {
      server.activeRequests = (server.activeRequests || 0) + 1;
    }
  }

  /**
   * Decrements in-flight active request.
   * If server is marked draining and pending removal, and activeRequests reaches 0,
   * automatically completes the removal.
   * @param {string} serverId
   */
  decrementActiveRequests(serverId) {
    const server = this.servers.find((s) => s.server_id === serverId);
    if (server) {
      server.activeRequests = Math.max(0, (server.activeRequests || 0) - 1);
      if (server.draining && server.pendingRemoval && server.activeRequests === 0) {
        this.removeServer(serverId, { force: true });
        // Lets the control plane persist a removal that no admin request triggered
        this.onAutoRemoved?.(serverId);
      }
    }
  }

  /**
   * Dynamically removes a server from the pool.
   * Prevents removal if server currently has in-flight requests, unless drainFirst or force is specified.
   * @param {string} serverId
   * @param {Object} [options={}]
   * @param {boolean} [options.drainFirst=false]
   * @param {boolean} [options.force=false]
   */
  removeServer(serverId, { drainFirst = false, force = false } = {}) {
    const index = this.servers.findIndex((s) => s.server_id === serverId);
    if (index === -1) {
      throw new Error(`Server '${serverId}' not found`);
    }

    const server = this.servers[index];
    if (server.activeRequests > 0 && !force) {
      if (drainFirst) {
        server.draining = true;
        server.pendingRemoval = true;
        server.drainingStartedAt = server.drainingStartedAt || new Date().toISOString();
        console.log(
          `[ServerPool] Server '${serverId}' marked for graceful draining and removal (${server.activeRequests} active requests).`
        );
        this.notifyListeners();
        return {
          ...server,
          draining: true,
          pendingRemoval: true,
          message: `Server '${serverId}' marked draining. Will be removed once ${server.activeRequests} in-flight requests complete.`
        };
      }

      const err = new Error(
        `[ACTIVE_REQUESTS] Cannot remove server '${serverId}' while it is currently processing active requests (${server.activeRequests} active)`
      );
      err.code = "ACTIVE_REQUESTS";
      throw err;
    }

    this.servers.splice(index, 1);
    console.log(`[ServerPool] Removed server '${serverId}' from pool.`);
    eventBus.emit("server.removed", `Server ${serverId} removed from pool`, { server_id: serverId }, "warning");
    this.notifyListeners();
    return { ...server };
  }

  /**
   * Places a server into DRAINING state.
   * A draining server receives no new requests, allowing in-flight requests to complete.
   * @param {string} serverId
   * @returns {Object}
   */
  drainServer(serverId) {
    const server = this.servers.find((s) => s.server_id === serverId);
    if (!server) {
      throw new Error(`Server '${serverId}' not found`);
    }

    const prevDraining = server.draining;
    server.draining = true;
    server.drainingStartedAt = new Date().toISOString();
    console.log(
      `[ServerPool] Server '${serverId}' marked DRAINING (${server.activeRequests} active requests).`
    );
    if (!prevDraining) {
      this.notifyListeners();
      eventBus.emit("server.draining", `Server ${serverId} is draining`, { server_id: serverId }, "warning");
    }
    return { ...server };
  }

  /**
   * Cancels DRAINING state for a server.
   * @param {string} serverId
   * @returns {Object}
   */
  undrainServer(serverId) {
    const server = this.servers.find((s) => s.server_id === serverId);
    if (!server) {
      throw new Error(`Server '${serverId}' not found`);
    }

    const prevDraining = server.draining;
    server.draining = false;
    server.drainingStartedAt = null;
    server.pendingRemoval = false;
    console.log(
      `[ServerPool] Server '${serverId}' cancelled DRAINING (restored to normal rotation).`
    );
    if (prevDraining) {
      this.notifyListeners();
      eventBus.emit("server.undrained", `Server ${serverId} returned to rotation`, { server_id: serverId }, "success");
    }
    return { ...server };
  }

  /**
   * Resets a server's circuit breaker to CLOSED.
   * @param {string} serverId
   */
  resetCircuitBreaker(serverId) {
    const server = this.servers.find((s) => s.server_id === serverId);
    if (!server) {
      throw new Error(`Server '${serverId}' not found`);
    }
    if (server.circuitBreaker) {
      server.circuitBreaker.reset();
      this.notifyListeners();
    }
    return { ...server };
  }

  /**
   * Returns only servers that are eligible for routing.
   * Excludes unhealthy, disabled, draining, and OPEN-circuit instances.
   * Supports context.excludeServerIds for safe retry alternation.
   * @param {Object} [context={}]
   */
  getEligibleServers(context = {}) {
    const excludeSet = context.excludeServerIds
      ? context.excludeServerIds instanceof Set
        ? context.excludeServerIds
        : new Set(context.excludeServerIds)
      : null;

    return this.servers.filter((s) => {
      if (excludeSet && excludeSet.has(s.server_id)) {
        return false;
      }
      return (
        s.healthy &&
        s.enabled &&
        !s.draining &&
        (!s.circuitBreaker || s.circuitBreaker.isAvailable())
      );
    });
  }

  /**
   * Update the health status of a backend server.
   * @param {string} serverId
   * @param {boolean} isHealthy
   * @returns {Object|null}
   */
  setServerHealth(serverId, isHealthy) {
    const server = this.servers.find((s) => s.server_id === serverId);
    if (!server) return null;

    server.lastHealthCheck = new Date().toISOString();
    if (isHealthy) {
      server.consecutiveSuccesses += 1;
      server.consecutiveFailures = 0;
    } else {
      server.consecutiveFailures += 1;
      server.consecutiveSuccesses = 0;
    }
    if (server.healthy !== isHealthy) this._applyHealth(server, isHealthy);
    return { ...server };
  }

  /**
   * Records the result of one health probe and flips health only once a threshold is
   * reached: `fall` consecutive failures take a healthy server out of rotation, `rise`
   * consecutive successes bring an unhealthy one back. This stops a single slow or lost
   * probe from flapping a server. The first probe of a server (at boot or after it is
   * added) and probes marked `decisive` (an admin just changed its simulated failure)
   * apply immediately.
   * @param {string} serverId
   * @param {boolean} ok
   * @param {{ rise?: number, fall?: number, decisive?: boolean }} [options]
   */
  recordHealthProbe(
    serverId,
    ok,
    { rise = config.healthCheck.rise, fall = config.healthCheck.fall, decisive = false, reason = null, latencyMs = null } = {}
  ) {
    const server = this.servers.find((s) => s.server_id === serverId);
    if (!server) return null;
    server.lastProbe = { ok, reason, latency_ms: latencyMs, at: new Date().toISOString() };
    if (!ok) server.lastFailure = { reason, at: server.lastProbe.at };

    const firstProbe = server.lastHealthCheck === null;
    if (ok) {
      server.consecutiveSuccesses += 1;
      server.consecutiveFailures = 0;
    } else {
      server.consecutiveFailures += 1;
      server.consecutiveSuccesses = 0;
    }
    server.lastHealthCheck = new Date().toISOString();

    let next = server.healthy;
    if (firstProbe || decisive) next = ok;
    else if (server.healthy && server.consecutiveFailures >= fall) next = false;
    else if (!server.healthy && server.consecutiveSuccesses >= rise) next = true;

    if (next !== server.healthy) {
      this._applyHealth(server, next, reason);
      this.onHealthTransition?.({ serverId, healthy: next, reason: next ? null : reason, latencyMs });
    }
    return { ...server };
  }

  _applyHealth(server, isHealthy, reason = null) {
    const previousHealth = server.healthy;
    server.healthy = isHealthy;
    console.log(
      `[ServerPool] Server '${server.server_id}' health changed: ${previousHealth ? "HEALTHY" : "UNHEALTHY"} -> ${isHealthy ? "HEALTHY" : "UNHEALTHY"}`
    );
    this.notifyListeners();
    eventBus.emit(
      "server.health",
      `Server ${server.server_id} is now ${isHealthy ? "HEALTHY" : "UNHEALTHY"}`,
      { server_id: server.server_id, healthy: isHealthy, ...(reason && !isHealthy ? { reason } : {}) },
      isHealthy ? "success" : "error"
    );
  }

  /**
   * Manually enable a backend server.
   * @param {string} serverId
   */
  enableServer(serverId) {
    const server = this.servers.find((s) => s.server_id === serverId);
    if (!server) return null;

    const prevEnabled = server.enabled;
    server.enabled = true;
    console.log(`[ServerPool] Server '${serverId}' manually ENABLED.`);
    if (!prevEnabled) {
      this.notifyListeners();
      eventBus.emit("server.enabled", `Server ${serverId} enabled`, { server_id: serverId }, "success");
    }
    return { ...server };
  }

  /**
   * Manually disable a backend server.
   * @param {string} serverId
   */
  disableServer(serverId) {
    const server = this.servers.find((s) => s.server_id === serverId);
    if (!server) return null;

    const prevEnabled = server.enabled;
    server.enabled = false;
    console.log(`[ServerPool] Server '${serverId}' manually DISABLED.`);
    if (prevEnabled) {
      this.notifyListeners();
      eventBus.emit("server.disabled", `Server ${serverId} disabled`, { server_id: serverId }, "warning");
    }
    return { ...server };
  }
}

// Export singleton instance for load balancer lifecycle
export const serverPool = new ServerPool();
export { ServerPool };
