import { BaseStrategy } from "./baseStrategy.js";

const MAX_COUNTER = 1000000000;

/**
 * Round Robin Strategy.
 * Deterministic sequential modulo distribution across all eligible backend instances.
 */
export class RoundRobinStrategy extends BaseStrategy {
  constructor() {
    super(
      "round-robin",
      "Round Robin",
      "Distributes requests sequentially and cyclically across all active healthy servers."
    );
    this.currentIndex = 0;
  }

  /**
   * Selects the next eligible backend server using pure Round Robin.
   * @param {import('../core/serverPool.js').ServerPool} pool
   * @param {Object} [context={}]
   * @returns {Object|null}
   */
  selectNextServer(pool, context = {}) {
    const eligibleServers = pool.getEligibleServers();

    if (!eligibleServers || eligibleServers.length === 0) {
      return null;
    }

    const selectedIndex = this.currentIndex % eligibleServers.length;
    const selectedServer = eligibleServers[selectedIndex];

    // Advance pointer safely
    this.currentIndex = (this.currentIndex + 1) % MAX_COUNTER;

    return selectedServer;
  }

  /**
   * Resets the circular pointer back to 0.
   */
  reset() {
    this.currentIndex = 0;
  }

  /**
   * Returns current internal index for test inspection.
   */
  getCurrentIndex() {
    return this.currentIndex;
  }
}
