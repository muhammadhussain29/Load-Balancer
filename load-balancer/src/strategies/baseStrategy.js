/**
 * Base abstract class for all Load Balancing Strategies.
 * Defines the contract that every algorithm implementation must adhere to.
 */
export class BaseStrategy {
  /**
   * @param {string} id - Unique strategy identifier (e.g., 'round-robin')
   * @param {string} name - Human-readable algorithm name
   * @param {string} description - Brief summary of selection mechanics
   */
  constructor(id, name, description) {
    if (new.target === BaseStrategy) {
      throw new TypeError("Cannot instantiate abstract BaseStrategy directly");
    }
    this.id = id;
    this.name = name;
    this.description = description;
  }

  /**
   * Selects an eligible backend server according to the strategy's logic.
   * @param {import('../core/serverPool.js').ServerPool} pool - Server pool instance
   * @param {Object} [context={}] - Request context (e.g. { clientIp, url, method, headers })
   * @returns {Object|null} Selected server object or null if none eligible
   */
  selectNextServer(pool, context = {}) {
    throw new Error(`selectNextServer() must be implemented by strategy '${this.id}'`);
  }

  /**
   * Optional lifecycle hook invoked when the pool structure, health, or weights change.
   */
  onPoolModified() {}

  /**
   * Resets internal state counters or caches if applicable.
   */
  reset() {}

  /**
   * Returns metadata descriptor for this strategy.
   * @returns {{ id: string, name: string, description: string }}
   */
  getInfo() {
    return {
      id: this.id,
      name: this.name,
      description: this.description
    };
  }
}
