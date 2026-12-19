import { Redis } from "ioredis";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { logger } from "./logger.js";

const PREFIX = "nexus:shop:";
let client: Redis | null = null;

/** Local counters exposed through /api/system/info. */
export const cacheStats = { hits: 0, misses: 0, bypass: 0, invalidations: 0 };

function redis(): Redis | null {
  if (!env.REDIS_URL) return null;
  if (!client) {
    client = new Redis(env.REDIS_URL, {
      connectionName: `nexus-shop-${env.SERVER_ID}`,
      // Fail fast instead of queueing: a slow or absent cache must never slow the API down
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      commandTimeout: 250,
      // No overlapping reconnects (slow DNS failures would pile up in libuv's pool)
      connectTimeout: 6000,
      retryStrategy: (times) => Math.min(250 * 2 ** Math.min(times, 6), 10000),
    });
    let lastError = "";
    client.on("error", (err) => {
      if (err.message !== lastError) logger.warn({ err: err.message }, "redis cache error");
      lastError = err.message;
    });
    client.on("ready", () => {
      lastError = "";
      logger.info("redis cache connected");
    });
  }
  return client;
}

export function cacheStatus(): "up" | "down" | "disabled" {
  const c = redis();
  if (!c) return "disabled";
  return c.status === "ready" ? "up" : "down";
}

const versionKey = (namespace: string) => `${PREFIX}${namespace}:version`;

/**
 * Invalidates every cached entry of a namespace in O(1) by bumping its version;
 * old entries are never read again and simply expire.
 */
export async function invalidate(namespace: string): Promise<void> {
  const c = redis();
  if (!c || c.status !== "ready") return;
  try {
    await c.incr(versionKey(namespace));
    cacheStats.invalidations++;
  } catch (err) {
    logger.warn({ err: (err as Error).message, namespace }, "cache invalidation failed");
  }
}

/** Stable key: path + alphabetically sorted query + representation variant. */
function requestKey(req: Request, variant: string): string {
  const url = new URL(req.originalUrl, "http://cache.local");
  url.searchParams.sort();
  return `${variant}:${url.pathname}?${url.searchParams.toString()}`;
}

interface CachedResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

const REPLAYED_HEADERS = ["x-api-version"];

/**
 * Cache-aside middleware for public GET endpoints.
 * Sets `X-Cache: HIT | MISS | BYPASS` so cache behaviour is visible through the load balancer.
 */
export function cacheResponse(namespace: string, ttlSeconds = env.CACHE_TTL_SECONDS) {
  return async (req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Vary", "x-version");
    const c = redis();
    if (req.method !== "GET" || !c || c.status !== "ready") {
      cacheStats.bypass++;
      res.setHeader("X-Cache", "BYPASS");
      return next();
    }

    try {
      const variant = ["v2", "2"].includes(String(req.headers["x-version"] ?? "").toLowerCase()) ? "v2" : "v1";
      const version = (await c.get(versionKey(namespace))) ?? "0";
      const key = `${PREFIX}${namespace}:${version}:${requestKey(req, variant)}`;
      const cached = await c.get(key);

      if (cached) {
        const entry = JSON.parse(cached) as CachedResponse;
        cacheStats.hits++;
        for (const [name, value] of Object.entries(entry.headers)) res.setHeader(name, value);
        res.setHeader("X-Cache", "HIT");
        res.status(entry.status).type("application/json").send(entry.body);
        return;
      }

      cacheStats.misses++;
      res.setHeader("X-Cache", "MISS");
      const originalJson = res.json.bind(res);
      res.json = (body: unknown) => {
        if (res.statusCode === 200) {
          const headers: Record<string, string> = {};
          for (const name of REPLAYED_HEADERS) {
            const value = res.getHeader(name);
            if (value !== undefined) headers[name] = String(value);
          }
          const entry: CachedResponse = { status: 200, headers, body: JSON.stringify(body) };
          c.set(key, JSON.stringify(entry), "EX", ttlSeconds).catch(() => undefined);
        }
        return originalJson(body);
      };
      next();
    } catch (err) {
      // Any cache failure degrades to an uncached response
      logger.warn({ err: (err as Error).message }, "cache lookup failed");
      cacheStats.bypass++;
      res.setHeader("X-Cache", "BYPASS");
      next();
    }
  };
}

/** Test helper: removes all keys in the configured cache database. */
export async function flushCache(): Promise<void> {
  const c = redis();
  if (c && c.status === "ready") await c.flushdb();
}

/** Waits briefly for the connection (used at startup and in tests). */
export async function waitForCache(timeoutMs = 2000): Promise<boolean> {
  const c = redis();
  if (!c) return false;
  if (c.status === "ready") return true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    c.once("ready", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

export async function disconnectCache(): Promise<void> {
  if (client) await client.quit().catch(() => undefined);
}
