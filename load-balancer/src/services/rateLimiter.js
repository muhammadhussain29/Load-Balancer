import { config } from "../config/servers.js";
import { eventBus } from "./eventBus.js";
import { redisClient } from "./redisClient.js";

/**
 * Atomic token bucket. Uses the Redis server clock so every load-balancer
 * replica refills the same bucket consistently.
 * KEYS[1] bucket key · ARGV[1] capacity · ARGV[2] refill tokens per millisecond
 * Returns { allowed (0|1), remaining tokens (string), retry-after ms }
 */
const TOKEN_BUCKET_LUA = `
local capacity = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local data = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(data[1]) or capacity
local ts = tonumber(data[2]) or now
tokens = math.min(capacity, tokens + math.max(0, now - ts) * rate)
local allowed = 0
local retry = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  retry = math.ceil((1 - tokens) / rate)
end
redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'ts', tostring(now))
redis.call('PEXPIRE', KEYS[1], math.ceil(capacity / rate) + 1000)
return { allowed, tostring(tokens), retry }
`;

const MAX_MEMORY_BUCKETS = 10000;

/**
 * Per-client rate limiter (token bucket).
 *
 * - With Redis: one shared bucket per client across all load-balancer replicas.
 * - Without Redis (not configured or unreachable): per-instance in-memory buckets,
 *   so protection degrades gracefully instead of failing open or closed.
 */
class RateLimiter {
  constructor(options = config.rateLimit) {
    this.settings = {
      enabled: Boolean(options.enabled),
      capacity: options.capacity,
      refillPerSecond: options.refillPerSecond
    };
    this.memoryBuckets = new Map();
    this.stats = { allowed: 0, rejected: 0, redisChecks: 0, memoryChecks: 0, lastRejectedAt: null };
    this.commandRegistered = false;

    // Apply configuration changes made on other replicas
    eventBus.onRemote("ratelimit.config", (event) => this._apply(event.data, false));
    // Replicas starting (or reconnecting) after a change load the shared policy
    redisClient.onReady(() => this.loadSharedSettings());
  }

  get settingsKey() {
    return `${config.redis.keyPrefix}ratelimit:settings`;
  }

  /** Loads the cluster-wide policy from Redis, if one has been saved. */
  async loadSharedSettings() {
    if (!redisClient.available) return false;
    const raw = await redisClient.client.get(this.settingsKey);
    if (!raw) return false;
    this._apply(JSON.parse(raw), false);
    console.log(`[RateLimiter] Loaded shared policy: ${raw}`);
    return true;
  }

  getSettings() {
    return { ...this.settings };
  }

  /** Validates and applies new settings, broadcasting them to other replicas. */
  updateSettings(updates = {}) {
    const next = { ...this.settings };
    if (updates.enabled !== undefined) next.enabled = Boolean(updates.enabled);
    if (updates.capacity !== undefined) {
      const capacity = Number(updates.capacity);
      if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100000) {
        throw new Error("capacity must be an integer between 1 and 100000");
      }
      next.capacity = capacity;
    }
    if (updates.refillPerSecond !== undefined) {
      const rate = Number(updates.refillPerSecond);
      if (!Number.isFinite(rate) || rate <= 0 || rate > 100000) {
        throw new Error("refillPerSecond must be a number between 0 and 100000");
      }
      next.refillPerSecond = rate;
    }
    return this._apply(next, true);
  }

  _apply(next, broadcast) {
    this.settings = {
      enabled: Boolean(next.enabled),
      capacity: Number(next.capacity),
      refillPerSecond: Number(next.refillPerSecond)
    };
    this.memoryBuckets.clear();
    if (broadcast) {
      if (redisClient.available) {
        redisClient.client.set(this.settingsKey, JSON.stringify(this.settings)).catch(() => {});
      }
      eventBus.emit(
        "ratelimit.config",
        `Rate limiting ${this.settings.enabled ? "enabled" : "disabled"} (burst ${this.settings.capacity}, ${this.settings.refillPerSecond}/s)`,
        this.settings
      );
    }
    return this.getSettings();
  }

  getStatus() {
    return {
      ...this.getSettings(),
      backend: redisClient.available ? "redis" : "memory",
      stats: { ...this.stats }
    };
  }

  resetStats() {
    this.stats = { allowed: 0, rejected: 0, redisChecks: 0, memoryChecks: 0, lastRejectedAt: null };
  }

  /**
   * Consumes one token for `clientKey`.
   * @returns {Promise<{allowed: boolean, remaining: number, retryAfterMs: number, limit: number, source: string}>}
   */
  async consume(clientKey) {
    const { capacity, refillPerSecond } = this.settings;
    let result = null;

    if (redisClient.available) {
      try {
        result = await this._consumeRedis(clientKey, capacity, refillPerSecond);
        this.stats.redisChecks++;
      } catch {
        result = null; // fall back to memory on any Redis error
      }
    }
    if (!result) {
      result = this._consumeMemory(clientKey, capacity, refillPerSecond);
      this.stats.memoryChecks++;
    }

    if (result.allowed) {
      this.stats.allowed++;
    } else {
      this.stats.rejected++;
      this.stats.lastRejectedAt = new Date().toISOString();
    }
    return { ...result, limit: capacity };
  }

  async _consumeRedis(clientKey, capacity, refillPerSecond) {
    const redis = redisClient.client;
    if (!this.commandRegistered || !redis.nexusTokenBucket) {
      redis.defineCommand("nexusTokenBucket", { numberOfKeys: 1, lua: TOKEN_BUCKET_LUA });
      this.commandRegistered = true;
    }
    const key = `${config.redis.keyPrefix}rl:${clientKey}`;
    const [allowed, tokens, retry] = await redis.nexusTokenBucket(key, capacity, refillPerSecond / 1000);
    return {
      allowed: Number(allowed) === 1,
      remaining: Math.max(0, Math.floor(Number(tokens))),
      retryAfterMs: Number(retry),
      source: "redis"
    };
  }

  _consumeMemory(clientKey, capacity, refillPerSecond) {
    const now = Date.now();
    const rate = refillPerSecond / 1000;
    let bucket = this.memoryBuckets.get(clientKey);
    if (!bucket) {
      if (this.memoryBuckets.size >= MAX_MEMORY_BUCKETS) {
        // Evict the oldest bucket (Map preserves insertion order)
        this.memoryBuckets.delete(this.memoryBuckets.keys().next().value);
      }
      bucket = { tokens: capacity, ts: now };
      this.memoryBuckets.set(clientKey, bucket);
    }
    bucket.tokens = Math.min(capacity, bucket.tokens + Math.max(0, now - bucket.ts) * rate);
    bucket.ts = now;

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return { allowed: true, remaining: Math.floor(bucket.tokens), retryAfterMs: 0, source: "memory" };
    }
    return {
      allowed: false,
      remaining: 0,
      retryAfterMs: Math.ceil((1 - bucket.tokens) / rate),
      source: "memory"
    };
  }
}

export const rateLimiter = new RateLimiter();
export { RateLimiter, TOKEN_BUCKET_LUA };
