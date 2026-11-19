import { BaseStrategy } from "./baseStrategy.js";

/**
 * Weighted Round Robin Strategy.
 * Implements Nginx Smooth Weighted Round Robin algorithm.
 * Distributes requests proportionally according to assigned server weights,
 * interleaving requests smoothly rather than delivering bursts to high-weight nodes.
 */
export class WeightedRoundRobinStrategy extends BaseStrategy {
  constructor() {
    super(
      "weighted-round-robin",
      "Weighted Round Robin",
      "Distributes traffic proportionally according to server weights with smooth interleaving."
    );
    /** @type {Map<string, number>} */
    this.currentWeights = new Map();
  }

  /**
   * Selects the next eligible backend server using Smooth Weighted Round Robin.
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

    // Calculate total effective weight of currently eligible nodes
    let totalWeight = 0;
    for (const server of eligibleServers) {
      totalWeight += Math.max(1, parseInt(server.weight, 10) || 1);
    }

    let bestServer = null;
    let maxCurrentWeight = -Infinity;

    // 1. For each eligible node, increment currentWeight by effective weight
    // 2. Select node with greatest currentWeight
    for (const server of eligibleServers) {
      const serverId = server.server_id;
      const weight = Math.max(1, parseInt(server.weight, 10) || 1);
      const prevWeight = this.currentWeights.get(serverId) || 0;
      const newWeight = prevWeight + weight;

      this.currentWeights.set(serverId, newWeight);

      if (bestServer === null || newWeight > maxCurrentWeight) {
        maxCurrentWeight = newWeight;
        bestServer = server;
      }
    }

    // 3. Subtract totalWeight from selected server's currentWeight
    if (bestServer) {
      const updated = (this.currentWeights.get(bestServer.server_id) || 0) - totalWeight;
      this.currentWeights.set(bestServer.server_id, updated);
    }

    return bestServer;
  }

  /**
   * Cleans up weights when pool structure changes.
   */
  onPoolModified() {
    this.currentWeights.clear();
  }

  /**
   * Resets internal weight tracking.
   */
  reset() {
    this.currentWeights.clear();
  }
}
