import Redis from "ioredis";
import { config } from "../config/servers.js";

/**
 * Optional Redis connectivity for shared load-balancer state.
 *
 * Two connections are used: one for commands and one dedicated to pub/sub
 * (a subscribed connection cannot issue regular commands). Commands fail fast
 * instead of queueing while Redis is down, so callers can fall back to
 * in-memory behaviour without adding latency to proxied requests.
 */
class RedisClient {
  constructor(url = config.redis.url) {
    this.url = url;
    this.client = null;
    this.subscriber = null;
    this.lastError = null;
    /** Callbacks run every time the command connection becomes ready (incl. reconnects). */
    this.readyListeners = [];
  }

  onReady(listener) {
    this.readyListeners.push(listener);
  }

  get configured() {
    return Boolean(this.url);
  }

  /** True when the command connection is ready to serve requests. */
  get available() {
    return Boolean(this.client && this.client.status === "ready");
  }

  status() {
    if (!this.configured) return "disabled";
    return this.available ? "up" : "down";
  }

  _create(name) {
    const conn = new Redis(this.url, {
      connectionName: `nexus-lb-${config.instanceId}-${name}`,
      lazyConnect: true,
      enableOfflineQueue: name === "sub", // subscriber may queue SUBSCRIBE until connected
      maxRetriesPerRequest: 1,
      // A stalled (not just disconnected) Redis must not stall proxied requests:
      // commands time out quickly and callers fall back to in-memory state.
      commandTimeout: name === "cmd" ? 150 : undefined,
      // Reconnect attempts must never overlap: when the Redis host disappears its DNS
      // lookup can take seconds, and overlapping lookups exhaust libuv's thread pool,
      // delaying the backend lookups the proxy depends on. Hence a connect timeout
      // longer than a failing lookup and exponential backoff capped at 10 s.
      connectTimeout: 6000,
      retryStrategy: (times) => Math.min(250 * 2 ** Math.min(times, 6), 10000)
    });
    conn.on("error", (err) => {
      if (this.lastError !== err.message) {
        console.warn(`[Redis:${name}] ${err.message}`);
        this.lastError = err.message;
      }
    });
    conn.on("ready", () => {
      this.lastError = null;
      console.log(`[Redis:${name}] connected (${this.url.replace(/\/\/.*@/, "//***@")})`);
      if (name === "cmd") {
        for (const listener of this.readyListeners) {
          Promise.resolve()
            .then(() => listener())
            .catch((err) => console.warn(`[Redis] ready listener failed: ${err.message}`));
        }
      }
    });
    return conn;
  }

  /** Opens both connections. Never throws: Redis is optional. */
  async connect() {
    if (!this.configured || this.client) return;
    this.client = this._create("cmd");
    this.subscriber = this._create("sub");
    await Promise.allSettled([this.client.connect(), this.subscriber.connect()]);
  }

  async disconnect() {
    await Promise.allSettled([this.client?.quit(), this.subscriber?.quit()]);
    this.client = null;
    this.subscriber = null;
  }
}

/**
 * Pub/sub channels are global to a Redis server and ignore the logical database
 * (SELECT). Channel names therefore include the database number from the URL, so
 * environments sharing one Redis on different databases (e.g. tests on DB 2 and the
 * running stack on DB 0) never receive each other's messages.
 */
export function channelNamespace(url = config.redis.url) {
  if (!url) return "0";
  try {
    const db = new URL(url).pathname.replace("/", "");
    return /^\d+$/.test(db) ? db : "0";
  } catch {
    return "0";
  }
}

export const redisClient = new RedisClient();
export { RedisClient };
