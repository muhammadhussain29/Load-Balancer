import { RoundRobinStrategy } from "./roundRobinStrategy.js";
import { WeightedRoundRobinStrategy } from "./weightedRoundRobinStrategy.js";
import { RandomStrategy } from "./randomStrategy.js";
import { WeightedRandomStrategy } from "./weightedRandomStrategy.js";
import { LeastConnectionsStrategy } from "./leastConnectionsStrategy.js";
import { WeightedLeastConnectionsStrategy } from "./weightedLeastConnectionsStrategy.js";
import { IpHashStrategy } from "./ipHashStrategy.js";
import { ConsistentHashStrategy } from "./consistentHashStrategy.js";
import { serverPool } from "../core/serverPool.js";
import { eventBus } from "../services/eventBus.js";

/**
 * Strategy Manager orchestrates all selectable load balancing algorithms.
 * Allows runtime strategy switching without restarting the server.
 */
class StrategyManager {
  constructor() {
    /** @type {Map<string, import('./baseStrategy.js').BaseStrategy>} */
    this.strategies = new Map();

    // Register all 8 algorithms in the specified order
    this.registerStrategy(new RoundRobinStrategy());
    this.registerStrategy(new WeightedRoundRobinStrategy());
    this.registerStrategy(new RandomStrategy());
    this.registerStrategy(new WeightedRandomStrategy());
    this.registerStrategy(new LeastConnectionsStrategy());
    this.registerStrategy(new WeightedLeastConnectionsStrategy());
    this.registerStrategy(new IpHashStrategy());
    this.registerStrategy(new ConsistentHashStrategy());

    // Default algorithm
    this.activeAlgorithmId = "round-robin";
    this.activeStrategy = this.strategies.get("round-robin");

    // Listen to serverPool modifications to invalidate ring caches or reset smooth weights
    serverPool.addListener(() => this.notifyPoolModified());
  }

  /**
   * Registers a strategy into the manager.
   * @param {import('./baseStrategy.js').BaseStrategy} strategy
   */
  registerStrategy(strategy) {
    this.strategies.set(strategy.id, strategy);
  }

  /**
   * Gets the identifier of the currently active algorithm.
   * @returns {string}
   */
  getActiveAlgorithmId() {
    return this.activeAlgorithmId;
  }

  /**
   * Gets the instance of the currently active strategy.
   * @returns {import('./baseStrategy.js').BaseStrategy}
   */
  getActiveStrategy() {
    return this.activeStrategy;
  }

  /**
   * Switches the active load balancing algorithm at runtime.
   * @param {string} algorithmId
   * @returns {Object} Strategy metadata
   */
  setAlgorithm(algorithmId) {
    if (!algorithmId || typeof algorithmId !== "string") {
      throw new Error("Algorithm parameter must be a non-empty string");
    }

    const normalizedId = algorithmId.trim().toLowerCase();
    const strategy = this.strategies.get(normalizedId);

    if (!strategy) {
      const supported = Array.from(this.strategies.keys()).join(", ");
      throw new Error(
        `Unsupported algorithm '${algorithmId}'. Supported algorithms are: ${supported}`
      );
    }

    this.activeAlgorithmId = normalizedId;
    this.activeStrategy = strategy;
    this.activeStrategy.reset();

    console.log(`[LB] Load balancing algorithm switched to: ${strategy.name} (${strategy.id})`);
    eventBus.emit("algorithm.changed", `Algorithm switched to ${strategy.name}`, { algorithm: strategy.id });
    return strategy.getInfo();
  }

  /**
   * Returns list of all supported algorithms with metadata.
   * @returns {Array<{ id: string, name: string, description: string }>}
   */
  getSupportedAlgorithms() {
    return Array.from(this.strategies.values()).map((s) => s.getInfo());
  }

  /**
   * Selects an eligible backend server using the active strategy.
   * @param {import('../core/serverPool.js').ServerPool} pool
   * @param {Object} [context={}]
   * @returns {Object|null}
   */
  selectNextServer(pool, context = {}) {
    if (
      context.excludeServerIds &&
      (context.excludeServerIds.size > 0 || context.excludeServerIds.length > 0)
    ) {
      const filteredPool = {
        getEligibleServers: (ctx = {}) => pool.getEligibleServers({ ...context, ...ctx }),
        getAllServers: () => pool.getAllServers(),
        getServerById: (id) => pool.getServerById(id)
      };
      return this.activeStrategy.selectNextServer(filteredPool, context);
    }
    return this.activeStrategy.selectNextServer(pool, context);
  }

  /**
   * Notifies active strategy of pool mutations.
   */
  notifyPoolModified() {
    for (const strategy of this.strategies.values()) {
      strategy.onPoolModified();
    }
  }

  /**
   * Resets active strategy state (for tests).
   */
  reset() {
    for (const strategy of this.strategies.values()) {
      strategy.reset();
    }
    this.activeAlgorithmId = "round-robin";
    this.activeStrategy = this.strategies.get("round-robin");
  }
}

export const strategyManager = new StrategyManager();
export { StrategyManager };
