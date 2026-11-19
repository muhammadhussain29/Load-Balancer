import { BaseStrategy } from "./baseStrategy.js";

/**
 * Least Connections Strategy.
 * Routes traffic to the backend server with the lowest number of active in-flight requests.
 * Uses Round Robin to break ties evenly when multiple servers share the same active connection count.
 */
export class LeastConnectionsStrategy extends BaseStrategy {
  constructor() {
    super(
      "least-connections",
      "Least Connections",
      "Directs traffic to the server with the fewest active in-flight requests."
    );
    this.tieBreakerIndex = 0;
  }

  /**
   * Selects the server with minimum activeRequests.
   * @param {import('../core/serverPool.js').ServerPool} pool
   * @param {Object} [context={}]
   * @returns {Object|null}
   */
  selectNextServer(pool, context = {}) {
    const eligibleServers = pool.getEligibleServers();

    if (!eligibleServers || eligibleServers.length === 0) {
      return null;
    }

    if (eligibleServers.length === 1) {
      return eligibleServers[0];
    }

    // Find minimum active requests count
    let minActive = Infinity;
    for (const server of eligibleServers) {
      const active = server.activeRequests || 0;
      if (active < minActive) {
        minActive = active;
      }
    }

    // Collect all servers tied with the minimum active count
    const bestCandidates = eligibleServers.filter(
      (s) => (s.activeRequests || 0) === minActive
    );

    if (bestCandidates.length === 1) {
      return bestCandidates[0];
    }

    // Break ties deterministically in circular fashion
    const selected = bestCandidates[this.tieBreakerIndex % bestCandidates.length];
    this.tieBreakerIndex = (this.tieBreakerIndex + 1) % 1000000000;
    return selected;
  }

  reset() {
    this.tieBreakerIndex = 0;
  }
}
