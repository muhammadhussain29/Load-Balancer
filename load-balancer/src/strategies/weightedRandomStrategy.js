import { BaseStrategy } from "./baseStrategy.js";

/**
 * Weighted Random Strategy.
 * Selects an eligible backend server at random, where the probability of selection
 * is directly proportional to each server's assigned capacity weight.
 */
export class WeightedRandomStrategy extends BaseStrategy {
  constructor() {
    super(
      "weighted-random",
      "Weighted Random",
      "Random selection with probabilities proportional to assigned server capacity weights."
    );
  }

  /**
   * Selects an eligible backend server using weighted random probability.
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

    // Calculate sum of weights
    let totalWeight = 0;
    for (const server of eligibleServers) {
      totalWeight += Math.max(1, parseInt(server.weight, 10) || 1);
    }

    // Generate random threshold within [0, totalWeight)
    const threshold = Math.random() * totalWeight;

    let cumulative = 0;
    for (const server of eligibleServers) {
      cumulative += Math.max(1, parseInt(server.weight, 10) || 1);
      if (threshold < cumulative) {
        return server;
      }
    }

    // Fallback to last node in edge cases of precision rounding
    return eligibleServers[eligibleServers.length - 1];
  }
}
