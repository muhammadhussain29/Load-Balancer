import { BaseStrategy } from "./baseStrategy.js";

/**
 * Normalizes client IP address to standard representation.
 * @param {string} rawIp
 * @returns {string}
 */
export function normalizeClientIp(rawIp) {
  if (!rawIp || typeof rawIp !== "string") {
    return "127.0.0.1";
  }

  let ip = rawIp.trim();

  // Strip IPv6 zone index (e.g. fe80::1%eth0)
  if (ip.includes("%")) {
    ip = ip.split("%")[0];
  }

  // Handle IPv6 mapped IPv4 address (e.g. ::ffff:192.168.1.5)
  if (ip.startsWith("::ffff:")) {
    ip = ip.slice("::ffff:".length);
  }

  // Normalize loopback variations
  if (ip === "::1" || ip === "0:0:0:0:0:0:0:1") {
    ip = "127.0.0.1";
  }

  return ip;
}

/**
 * 32-bit FNV-1a hash for string inputs.
 * Returns an unsigned 32-bit integer.
 * @param {string} str
 * @returns {number}
 */
export function hashString32(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * IP Hash Strategy.
 * Consistently routes requests from the same client IP address to the same backend server.
 * Provides session stickiness at the IP level without storing sessions in memory.
 */
export class IpHashStrategy extends BaseStrategy {
  constructor() {
    super(
      "ip-hash",
      "IP Hash",
      "Consistently routes requests from the same client IP to the same backend server."
    );
  }

  /**
   * Selects an eligible backend server deterministically by hashing the client IP.
   * @param {import('../core/serverPool.js').ServerPool} pool
   * @param {Object} [context={}]
   * @param {string} [context.clientIp]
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

    const clientIp = normalizeClientIp(context.clientIp || "127.0.0.1");
    const hash = hashString32(clientIp);

    const selectedIndex = hash % eligibleServers.length;
    return eligibleServers[selectedIndex];
  }
}
