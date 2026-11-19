import { BaseStrategy } from "./baseStrategy.js";
import { normalizeClientIp, hashString32 } from "./ipHashStrategy.js";

const DEFAULT_VIRTUAL_NODES_PER_WEIGHT = 100;

/**
 * Consistent Hashing Strategy with Virtual Nodes.
 * Places servers on a circular 32-bit hash ring with virtual nodes proportional to server weight.
 * Minimizes key redistribution when nodes are added or removed (only ~1/N keys remapped).
 */
export class ConsistentHashStrategy extends BaseStrategy {
  /**
   * @param {number|Object} [options=100] Number of virtual nodes or config object
   */
  constructor(options = DEFAULT_VIRTUAL_NODES_PER_WEIGHT) {
    super(
      "consistent-hashing",
      "Consistent Hashing",
      "Virtual-node hash ring delivering session persistence with minimal key redistribution."
    );
    if (typeof options === "object" && options !== null) {
      this.virtualNodesPerWeight =
        options.virtualNodes || options.virtualNodesPerWeight || DEFAULT_VIRTUAL_NODES_PER_WEIGHT;
    } else {
      this.virtualNodesPerWeight =
        typeof options === "number" && options > 0 ? options : DEFAULT_VIRTUAL_NODES_PER_WEIGHT;
    }
    /** @type {Array<{ hash: number, server_id: string, server: Object }>|null} */
    this.ring = null;
    this.cachedFingerprint = "";
  }

  /**
   * Generates a fingerprint representing currently eligible servers and their weights.
   * @param {Array<Object>} eligibleServers
   * @returns {string}
   */
  _computeFingerprint(eligibleServers) {
    return eligibleServers
      .map((s) => `${s.server_id}:${s.weight}`)
      .sort()
      .join("|");
  }

  /**
   * Builds the virtual-node hash ring for currently eligible servers.
   * @param {Array<Object>} eligibleServers
   */
  _buildRing(eligibleServers) {
    const ring = [];

    for (const server of eligibleServers) {
      const weight = Math.max(1, parseInt(server.weight, 10) || 1);
      const vnodeCount = this.virtualNodesPerWeight * weight;

      for (let i = 0; i < vnodeCount; i++) {
        const vnodeKey = `${server.server_id}#vnode-${i}`;
        const hash = hashString32(vnodeKey);
        ring.push({
          hash,
          server_id: server.server_id,
          server
        });
      }
    }

    // Sort ring ascending by token hash
    ring.sort((a, b) => a.hash - b.hash);
    this.ring = ring;
  }

  /**
   * Finds the server for a given hash using binary search on the ring.
   * @param {number} keyHash
   * @returns {Object}
   */
  _findServerOnRing(keyHash) {
    if (!this.ring || this.ring.length === 0) {
      return null;
    }

    let low = 0;
    let high = this.ring.length - 1;

    // If keyHash is greater than the highest token on the ring, wrap around to ring[0]
    if (keyHash > this.ring[high].hash) {
      return this.ring[0].server;
    }

    let resultIndex = 0;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      if (this.ring[mid].hash >= keyHash) {
        resultIndex = mid;
        high = mid - 1; // Look for earlier matching or closest position
      } else {
        low = mid + 1;
      }
    }

    return this.ring[resultIndex].server;
  }

  /**
   * Selects an eligible server using consistent hashing on client IP / key.
   * @param {import('../core/serverPool.js').ServerPool} pool
   * @param {Object} [context={}]
   * @returns {Object|null}
   */
  selectNextServer(pool, context = {}) {
    const eligibleServers = pool.getEligibleServers();

    if (!eligibleServers || eligibleServers.length === 0) {
      this.ring = null;
      this.cachedFingerprint = "";
      return null;
    }

    if (eligibleServers.length === 1) {
      return eligibleServers[0];
    }

    // Check if ring needs to be rebuilt
    const currentFingerprint = this._computeFingerprint(eligibleServers);
    if (!this.ring || currentFingerprint !== this.cachedFingerprint) {
      this._buildRing(eligibleServers);
      this.cachedFingerprint = currentFingerprint;
    }

    // Determine request routing key (client IP or optional key context)
    const rawKey = context.key || context.clientIp || "127.0.0.1";
    const normalizedKey = normalizeClientIp(rawKey);
    const keyHash = hashString32(normalizedKey);

    return this._findServerOnRing(keyHash);
  }

  /**
   * Invalidate ring when pool is modified.
   */
  onPoolModified() {
    this.ring = null;
    this.cachedFingerprint = "";
  }

  reset() {
    this.ring = null;
    this.cachedFingerprint = "";
  }
}
