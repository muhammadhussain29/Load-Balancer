import { EventEmitter } from "node:events";
import { Redis } from "ioredis";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";

/**
 * Cross-replica message bus.
 *
 * Realtime events (ticker quotes, order updates) happen on whichever replica handled
 * the request, but clients are connected to arbitrary replicas behind the load
 * balancer. With Redis, messages go through pub/sub and every replica (including the
 * sender) receives them exactly once; without Redis they are delivered in-process.
 */
/**
 * Pub/sub channels ignore the logical database, so the database number from REDIS_URL
 * is part of every channel name: test runs (DB 1) and the running stack (DB 0) never
 * see each other's messages even when they share one Redis server.
 */
function databaseNamespace(): string {
  try {
    const db = new URL(env.REDIS_URL ?? "redis://x/0").pathname.replace("/", "");
    return /^\d+$/.test(db) ? db : "0";
  } catch {
    return "0";
  }
}
const PREFIX = `nexus:shop:bus:db${databaseNamespace()}:`;
const local = new EventEmitter();
local.setMaxListeners(0);

let publisher: Redis | null = null;
let subscriber: Redis | null = null;
const subscribedChannels = new Set<string>();

function connection(name: string, offlineQueue: boolean): Redis {
  const conn = new Redis(env.REDIS_URL!, {
    connectionName: `nexus-shop-${env.SERVER_ID}-${name}`,
    enableOfflineQueue: offlineQueue,
    maxRetriesPerRequest: offlineQueue ? null : 1,
    connectTimeout: 6000,
    retryStrategy: (times) => Math.min(250 * 2 ** Math.min(times, 6), 10000),
  });
  let lastError = "";
  conn.on("error", (err) => {
    if (err.message !== lastError) logger.warn({ err: err.message, conn: name }, "redis bus error");
    lastError = err.message;
  });
  conn.on("ready", () => (lastError = ""));
  return conn;
}

function ensureConnections() {
  if (!env.REDIS_URL || publisher) return;
  publisher = connection("pub", false);
  // The subscriber queues SUBSCRIBE until connected and re-subscribes after reconnects
  subscriber = connection("sub", true);
  subscriber.on("message", (channel: string, raw: string) => {
    try {
      local.emit(channel.slice(PREFIX.length), JSON.parse(raw));
    } catch {
      /* ignore malformed */
    }
  });
}

/** True when messages fan out across replicas (both connections ready). */
export function busDistributed(): boolean {
  return publisher?.status === "ready" && subscriber?.status === "ready";
}

export function publish(channel: string, message: unknown): void {
  ensureConnections();
  if (busDistributed()) {
    publisher!.publish(PREFIX + channel, JSON.stringify(message)).catch(() => {
      local.emit(channel, message); // Redis hiccup: at least deliver locally
    });
  } else {
    local.emit(channel, message);
  }
}

/** Subscribes to a channel; returns an unsubscribe function. */
export function subscribe<T = unknown>(channel: string, handler: (message: T) => void): () => void {
  ensureConnections();
  if (subscriber && !subscribedChannels.has(channel)) {
    subscribedChannels.add(channel);
    subscriber.subscribe(PREFIX + channel).catch((err) => {
      logger.warn({ err: err.message, channel }, "bus subscribe failed");
    });
  }
  local.on(channel, handler as (m: unknown) => void);
  return () => local.off(channel, handler as (m: unknown) => void);
}

/** Dedicated command connection for small coordination tasks (leader lease, tickets). */
export function busRedis(): Redis | null {
  ensureConnections();
  return publisher?.status === "ready" ? publisher : null;
}

export async function closeBus(): Promise<void> {
  await Promise.allSettled([publisher?.quit(), subscriber?.quit()]);
  publisher = null;
  subscriber = null;
  subscribedChannels.clear();
}
