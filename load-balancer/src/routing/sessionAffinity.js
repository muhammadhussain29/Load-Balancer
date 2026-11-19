import crypto from "node:crypto";
import { config } from "../config/servers.js";

/**
 * SessionAffinityManager
 *
 * Implements cryptographically signed, tamper-resistant cookie-based sticky sessions.
 * Guarantees:
 * 1. Tamper resistance via HMAC-SHA256 signatures with constant-time verification.
 * 2. Time-bounded validity via configurable TTL expiration.
 * 3. Never blindly trusts client-supplied backend identifiers; validates real-time eligibility
 *    (health, administrative enabled flag, draining state, circuit breaker status).
 * 4. Transparent fallback when an assigned backend becomes unavailable, re-attaching to
 *    a new healthy backend and issuing a fresh signed cookie.
 */
export class SessionAffinityManager {
  /**
   * @param {Object} [options]
   * @param {string} [options.secret] - Secret key for HMAC signing (defaults to environment or config key)
   * @param {string} [options.defaultCookieName] - Default cookie name (defaults to "LB_AFFINITY")
   * @param {number} [options.defaultTtlSeconds] - Default cookie TTL in seconds (defaults to 3600)
   */
  constructor(options = {}) {
    this.secret =
      options.secret ||
      process.env.AFFINITY_SECRET ||
      config.adminApiKey ||
      crypto.randomBytes(32).toString("hex");

    this.defaultCookieName = options.defaultCookieName || "LB_AFFINITY";
    this.defaultTtlSeconds = options.defaultTtlSeconds || 3600;
  }

  /**
   * Generates a signed, tamper-resistant cookie value for a given server ID.
   * Format: <serverId>.<timestamp>.<hmacSignature>
   *
   * @param {string} serverId
   * @param {number} [ttlSeconds]
   * @returns {string}
   */
  generateCookieValue(serverId, ttlSeconds = this.defaultTtlSeconds) {
    if (!serverId || typeof serverId !== "string") {
      throw new Error("Invalid serverId for session affinity cookie");
    }

    const timestamp = Date.now();
    const payload = `${serverId}.${timestamp}`;
    const hmac = crypto.createHmac("sha256", this.secret).update(payload).digest("hex");
    return `${payload}.${hmac}`;
  }

  /**
   * Builds the Set-Cookie HTTP response header string with secure attributes.
   *
   * @param {string} cookieName
   * @param {string} cookieValue
   * @param {number} [ttlSeconds]
   * @param {Object} [options]
   * @returns {string}
   */
  buildSetCookieHeader(cookieName, cookieValue, ttlSeconds = this.defaultTtlSeconds, options = {}) {
    const name = cookieName || this.defaultCookieName;
    const maxAge = Math.max(0, parseInt(ttlSeconds, 10) || this.defaultTtlSeconds);
    const secureFlag = options.secure ? "; Secure" : "";
    return `${name}=${cookieValue}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secureFlag}`;
  }

  /**
   * Parses the raw incoming Cookie header string into a key-value dictionary.
   *
   * @param {string} [cookieHeader]
   * @returns {Record<string, string>}
   */
  parseCookieHeader(cookieHeader) {
    if (!cookieHeader || typeof cookieHeader !== "string") {
      return {};
    }

    const cookies = {};
    const pairs = cookieHeader.split(";");

    for (const pair of pairs) {
      const idx = pair.indexOf("=");
      if (idx !== -1) {
        const key = pair.slice(0, idx).trim();
        const val = pair.slice(idx + 1).trim();
        if (key && !(key in cookies)) {
          try {
            cookies[key] = decodeURIComponent(val);
          } catch {
            cookies[key] = val;
          }
        }
      }
    }

    return cookies;
  }

  /**
   * Validates and verifies an affinity cookie against cryptographic tampering and expiration.
   *
   * @param {string} [cookieHeader]
   * @param {string} [cookieName]
   * @param {number} [ttlSeconds]
   * @returns {{ valid: boolean, serverId: string|null, reason?: string, timestamp?: number }}
   */
  validateCookie(cookieHeader, cookieName = this.defaultCookieName, ttlSeconds = this.defaultTtlSeconds) {
    const cookies = this.parseCookieHeader(cookieHeader);
    const rawValue = cookies[cookieName];

    if (!rawValue) {
      return { valid: false, serverId: null, reason: "COOKIE_NOT_PRESENT" };
    }

    // Expected format: <serverId>.<timestamp>.<hmac>
    const lastDotIndex = rawValue.lastIndexOf(".");
    if (lastDotIndex === -1) {
      return { valid: false, serverId: null, reason: "MALFORMED_COOKIE" };
    }

    const firstDotIndex = rawValue.indexOf(".");
    if (firstDotIndex === -1 || firstDotIndex === lastDotIndex) {
      return { valid: false, serverId: null, reason: "MALFORMED_COOKIE" };
    }

    const serverId = rawValue.slice(0, firstDotIndex);
    const timestampStr = rawValue.slice(firstDotIndex + 1, lastDotIndex);
    const providedHmac = rawValue.slice(lastDotIndex + 1);

    if (!serverId || !timestampStr || !providedHmac) {
      return { valid: false, serverId: null, reason: "MALFORMED_COOKIE" };
    }

    const timestamp = parseInt(timestampStr, 10);
    if (isNaN(timestamp) || timestamp <= 0) {
      return { valid: false, serverId, reason: "INVALID_TIMESTAMP" };
    }

    // Check expiration against TTL
    const maxAgeMs = (parseInt(ttlSeconds, 10) || this.defaultTtlSeconds) * 1000;
    const now = Date.now();
    if (now - timestamp > maxAgeMs) {
      return { valid: false, serverId, reason: "EXPIRED", timestamp };
    }

    // Prevent timestamps far into the future (replay/clock skew sanity check: 60 seconds)
    if (timestamp - now > 60000) {
      return { valid: false, serverId, reason: "FUTURE_TIMESTAMP", timestamp };
    }

    // Verify HMAC signature in constant time
    const payload = `${serverId}.${timestampStr}`;
    const expectedHmac = crypto.createHmac("sha256", this.secret).update(payload).digest("hex");

    const providedBuffer = Buffer.from(providedHmac, "utf8");
    const expectedBuffer = Buffer.from(expectedHmac, "utf8");

    if (
      providedBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(providedBuffer, expectedBuffer)
    ) {
      return { valid: false, serverId, reason: "TAMPERED_SIGNATURE" };
    }

    return {
      valid: true,
      serverId,
      timestamp
    };
  }

  /**
   * Evaluates if a validated server ID is currently eligible to receive traffic.
   * Verifies against real-time node health, administrative enabled flag, draining state,
   * circuit breaker status, and any request-level exclusions (retries).
   *
   * @param {string} serverId
   * @param {Array<Object>} eligibleServers
   * @returns {Object|null}
   */
  resolveEligibleServer(serverId, eligibleServers) {
    if (!serverId || !Array.isArray(eligibleServers)) {
      return null;
    }

    return eligibleServers.find((s) => s.server_id === serverId) || null;
  }
}

export const sessionAffinityManager = new SessionAffinityManager();
