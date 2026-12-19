import crypto from "node:crypto";
import { config } from "../config/servers.js";
import { channelNamespace, redisClient } from "./redisClient.js";

/** Resolved lazily: tests may point the shared client at another database. */
const channel = () => `${config.redis.keyPrefix}db${channelNamespace(redisClient.url)}:events`;
const MAX_EVENTS = 200;

/**
 * Cluster event bus.
 *
 * Operational events (health flips, circuit-breaker transitions, admin actions)
 * are kept in a bounded local feed and published over Redis pub/sub, so every
 * load-balancer replica shows the events of the whole cluster. Without Redis
 * the feed simply contains this instance's events.
 */
class EventBus {
  constructor() {
    this.events = [];
    this.subscribed = false;
    /** @type {Map<string, Set<Function>>} handlers for events received from other replicas */
    this.remoteHandlers = new Map();
  }

  /** Registers a handler for a given event type published by *other* replicas. */
  onRemote(type, handler) {
    if (!this.remoteHandlers.has(type)) this.remoteHandlers.set(type, new Set());
    this.remoteHandlers.get(type).add(handler);
  }

  /**
   * Records and broadcasts an event.
   * @param {string} type e.g. "server.health", "circuit.state", "algorithm.changed"
   * @param {string} message human readable summary
   * @param {Object} [data]
   * @param {"info"|"warning"|"error"|"success"} [severity]
   */
  emit(type, message, data = {}, severity = "info") {
    const event = {
      id: crypto.randomUUID(),
      type,
      severity,
      message,
      data,
      instance: config.instanceId,
      timestamp: new Date().toISOString()
    };
    this._store(event);

    if (redisClient.available) {
      redisClient.client.publish(channel(), JSON.stringify(event)).catch(() => {});
    }
    return event;
  }

  _store(event) {
    this.events.unshift(event);
    if (this.events.length > MAX_EVENTS) this.events.length = MAX_EVENTS;
  }

  /** Subscribes to events published by other replicas. */
  async start() {
    if (this.subscribed || !redisClient.subscriber) return;
    this.subscribed = true;
    const subscribed = channel();
    redisClient.subscriber.on("message", (incoming, raw) => {
      if (incoming !== subscribed) return;
      try {
        const event = JSON.parse(raw);
        // Our own events were stored locally when emitted
        if (event.instance === config.instanceId) return;
        this._store(event);
        for (const handler of this.remoteHandlers.get(event.type) || []) {
          try {
            handler(event);
          } catch (err) {
            console.error(`[EventBus] handler for ${event.type} failed:`, err.message);
          }
        }
      } catch {
        /* ignore malformed messages */
      }
    });
    await redisClient.subscriber.subscribe(subscribed).catch((err) => {
      console.warn(`[EventBus] subscribe failed: ${err.message}`);
    });
  }

  /**
   * @param {Object} [opts]
   * @param {number} [opts.limit=50]
   * @param {string} [opts.type] prefix filter, e.g. "server" or "circuit.state"
   */
  list({ limit = 50, type } = {}) {
    const items = type ? this.events.filter((e) => e.type.startsWith(type)) : this.events;
    return items.slice(0, Math.min(Math.max(1, limit), MAX_EVENTS));
  }

  clear() {
    this.events = [];
  }
}

export const eventBus = new EventBus();
export { EventBus };
