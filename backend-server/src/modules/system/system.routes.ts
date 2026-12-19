import os from "node:os";
import { Router, type Request, type Response } from "express";
import { env } from "../../config/env.js";
import { cacheStats, cacheStatus } from "../../lib/cache.js";
import { pingDatabase } from "../../lib/prisma.js";
import { simulation } from "../../middleware/simulation.js";

export const systemRouter = Router();
const startedAt = Date.now();

/** Liveness probe used by the load balancer's health checker. Never touches dependencies. */
systemRouter.get("/health", (_req, res) => {
  res.json({ status: "healthy", server_id: env.SERVER_ID, port: env.PORT });
});

/** Readiness probe: is this replica able to serve data requests? */
systemRouter.get("/ready", async (_req, res) => {
  const database = await pingDatabase();
  const ready = database !== "down";
  res.status(ready ? 200 : 503).json({
    status: ready ? "ready" : "not_ready",
    server_id: env.SERVER_ID,
    checks: { database, cache: cacheStatus() },
  });
});

/** Replica identity and runtime details — handy to watch the load balancer rotate. */
systemRouter.get("/api/system/info", async (_req, res) => {
  const mem = process.memoryUsage();
  res.json({
    success: true,
    data: {
      server_id: env.SERVER_ID,
      port: env.PORT,
      hostname: os.hostname(),
      version: process.env.npm_package_version ?? "2.0.0",
      node: process.version,
      uptime_seconds: Math.round((Date.now() - startedAt) / 1000),
      memory_mb: { rss: Math.round(mem.rss / 1048576), heap_used: Math.round(mem.heapUsed / 1048576) },
      dependencies: { database: await pingDatabase(), cache: cacheStatus() },
      cache: { ...cacheStats, ttl_seconds: env.CACHE_TTL_SECONDS },
      simulation: { delay: simulation.delay, failed: simulation.failed },
    },
  });
});

/**
 * Diagnostic echo endpoint (all methods). Reflects the request as the backend saw it,
 * including forwarding headers added by the load balancer. `?status=` sets the response code.
 */
function echo(req: Request, res: Response) {
  const statusCode = Number.parseInt(String(req.query.status), 10) || 200;
  res.status(statusCode).json({
    success: statusCode >= 200 && statusCode < 400,
    server_id: env.SERVER_ID,
    port: env.PORT,
    method: req.method,
    path: req.originalUrl || req.url,
    query: req.query,
    body: req.body,
    headers: {
      "x-request-id": req.headers["x-request-id"] ?? null,
      "x-forwarded-for": req.headers["x-forwarded-for"] ?? null,
      "x-forwarded-host": req.headers["x-forwarded-host"] ?? null,
      "x-forwarded-proto": req.headers["x-forwarded-proto"] ?? null,
    },
    message: "Request processed successfully",
    timestamp: new Date().toISOString(),
  });
}

systemRouter.all("/api/test", echo);
