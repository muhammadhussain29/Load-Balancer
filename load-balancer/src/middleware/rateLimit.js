import crypto from "node:crypto";
import { performance } from "node:perf_hooks";
import { rateLimiter } from "../services/rateLimiter.js";
import { metricsService } from "../services/metricsService.js";
import { INTERNAL_TRAFFIC_HEADER, INTERNAL_TRAFFIC_TOKEN } from "../utils/internalToken.js";

/** Constant-time check for the load balancer's own (load-test) traffic. */
function isInternalTraffic(req) {
  const provided = req.headers[INTERNAL_TRAFFIC_HEADER];
  if (typeof provided !== "string" || provided.length !== INTERNAL_TRAFFIC_TOKEN.length) return false;
  return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(INTERNAL_TRAFFIC_TOKEN));
}

/**
 * Per-client-IP rate limiting for proxied traffic (management API is not limited).
 * Sets IETF RateLimit-* headers; rejected requests get 429 + Retry-After.
 */
export async function rateLimitMiddleware(req, res, next) {
  const settings = rateLimiter.getSettings();
  // Remembered for metrics: load-test traffic is excluded from the durable request log
  req.lbInternal = isInternalTraffic(req);
  if (!settings.enabled || req.lbInternal) return next();

  const started = performance.now();
  const clientIp = req.socket.remoteAddress || req.ip || "unknown";
  const result = await rateLimiter.consume(clientIp);

  const resetSeconds = Math.ceil(
    (settings.capacity - result.remaining) / Math.max(settings.refillPerSecond, 0.001)
  );
  res.setHeader("RateLimit-Limit", String(result.limit));
  res.setHeader("RateLimit-Remaining", String(result.remaining));
  res.setHeader("RateLimit-Reset", String(Math.max(0, resetSeconds)));

  if (result.allowed) return next();

  const retryAfter = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
  const requestId = req.headers["x-request-id"] || crypto.randomUUID();
  res.setHeader("Retry-After", String(retryAfter));
  res.setHeader("x-request-id", requestId);

  metricsService.recordRequest({
    requestId,
    method: req.method,
    path: req.originalUrl || req.url,
    serverId: null,
    port: null,
    statusCode: 429,
    responseTimeMs: performance.now() - started,
    success: false,
    error: "Rate limit exceeded",
    retries: 0,
    rateLimited: true
  });

  return res.status(429).json({
    success: false,
    message: "Too Many Requests: rate limit exceeded",
    data: { limit: result.limit, retry_after_seconds: retryAfter, enforced_by: result.source }
  });
}
