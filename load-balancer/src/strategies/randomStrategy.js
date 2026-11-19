import { BaseStrategy } from "./baseStrategy.js";

/**
 * Random Strategy.
 * Selects an eligible backend server completely at random with equal probability.
 */
export class RandomStrategy extends BaseStrategy {
  constructor() {
    super(
      "random",
      "Random",
      "Selects an eligible backend instance randomly with uniform probability."
    );
  }

  /**
   * Selects a random eligible backend server.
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

    const randomIndex = Math.floor(Math.random() * eligibleServers.length);
    return eligibleServers[randomIndex];
  }
}
