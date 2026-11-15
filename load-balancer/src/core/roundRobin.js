import { RoundRobinStrategy } from "../strategies/roundRobinStrategy.js";

/**
 * Backward-compatible export for Round Robin selector.
 * Preserves existing contract while delegating to the modular strategies architecture.
 */
export const roundRobin = new RoundRobinStrategy();
export { RoundRobinStrategy as RoundRobinSelector };
