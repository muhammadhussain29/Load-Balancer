import { BaseStrategy } from "./baseStrategy.js";

/**
 * Weighted Least Connections Strategy.
 * Routes traffic to the backend server with the lowest connection-to-weight ratio:
 *   effective_load = activeRequests / weight
 * 
 * Compares nodes using cross-multiplication (activeRequestsA * weightB < activeRequestsB * weightA)
 * to avoid floating point division overhead and precision loss.
 */
export class WeightedLeastConnectionsStrategy extends BaseStrategy {
  constructor() {
    super(
      "weighted-least-connections",
      "Weighted Least Connections",
      "Balances connections relative to server capacity weights (activeRequests / weight)."
    );
    this.tieBreakerIndex = 0;
  }

  /**
   * Selects eligible server with lowest active connection to weight ratio.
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

    // Determine the minimum load ratio across eligible servers
    // Compare candidate with best using cross-multiplication:
    // candidate.active / candidate.weight vs best.active / best.weight
    // => candidate.active * best.weight vs best.active * candidate.weight
    let bestCandidates = [eligibleServers[0]];

    for (let i = 1; i < eligibleServers.length; i++) {
      const candidate = eligibleServers[i];
      const best = bestCandidates[0];

      const candActive = candidate.activeRequests || 0;
      const candWeight = Math.max(1, parseInt(candidate.weight, 10) || 1);

      const bestActive = best.activeRequests || 0;
      const bestWeight = Math.max(1, parseInt(best.weight, 10) || 1);

      const candScore = candActive * bestWeight;
      const bestScore = bestActive * candWeight;

      if (candScore < bestScore) {
        // Strict improvement found
        bestCandidates = [candidate];
      } else if (candScore === bestScore) {
        // Equal connection-to-weight ratio
        bestCandidates.push(candidate);
      }
    }

    if (bestCandidates.length === 1) {
      return bestCandidates[0];
    }

    // Break ties smoothly
    const selected = bestCandidates[this.tieBreakerIndex % bestCandidates.length];
    this.tieBreakerIndex = (this.tieBreakerIndex + 1) % 1000000000;
    return selected;
  }

  reset() {
    this.tieBreakerIndex = 0;
  }
}
