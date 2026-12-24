import http from "node:http";
import { safeLookup } from "../utils/ssrfValidator.js";
import crypto from "node:crypto";
import { performance } from "node:perf_hooks";
import { config } from "../config/servers.js";
import { serverPool } from "../core/serverPool.js";
import { shutdownManager } from "../core/shutdownManager.js";
import { routeRuleEngine } from "../routing/routeRuleEngine.js";
import { metricsService } from "../services/metricsService.js";
import { rateLimiter } from "../services/rateLimiter.js";
import { isProtectedInternalPath } from "../utils/pathSecurity.js";
import { filterHeaders } from "./proxyHandler.js";
import { streamRegistry } from "./streamRegistry.js";

/**
 * WebSocket (HTTP Upgrade) proxying.
 *
 * Express middleware never runs for upgrade requests, so this handler applies the same
 * gates as the HTTP path itself: shutdown guard, internal-path protection, client rate
 * limiting (one token per connection), rule-based routing with affinity, circuit
 * breaker permission and connection-level retries. After the backend answers 101 the
 * two sockets are piped together and tracked in the stream registry.
 */

const STATUS_TEXT = http.STATUS_CODES;

/** Writes a complete HTTP/1.1 response to a raw socket and closes it. */
function rejectSocket(socket, statusCode, message, extraHeaders = {}) {
  if (socket.destroyed) return;
  const body = JSON.stringify({ success: false, message, data: null });
  const headers = {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body),
    connection: "close",
    ...extraHeaders
  };
  const head =
    `HTTP/1.1 ${statusCode} ${STATUS_TEXT[statusCode] || "Error"}\r\n` +
    Object.entries(headers)
      .map(([k, v]) => `${k}: ${v}`)
      .join("\r\n") +
    "\r\n\r\n";
  socket.end(head + body);
}

/** Serialises headers (arrays allowed) into raw HTTP header lines. */
function headerLines(headers) {
  const lines = [];
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) lines.push(`${key}: ${v}`);
  }
  return lines;
}

function record({ requestId, req, backend, statusCode, startTime, error = null, retries = 0 }) {
  metricsService.recordRequest({
    requestId,
    method: "GET",
    path: req.url,
    serverId: backend?.server_id ?? null,
    port: backend?.port ?? null,
    statusCode,
    responseTimeMs: performance.now() - startTime,
    success: statusCode === 101,
    error,
    retries,
    streaming: statusCode === 101
  });
}

export async function handleUpgrade(req, socket, head) {
  const startTime = performance.now();
  const requestId = req.headers["x-request-id"] || crypto.randomUUID();
  const targetUrl = req.url || "/";
  const clientIp = socket.remoteAddress;

  socket.on("error", () => socket.destroy());

  if (shutdownManager.isShuttingDown) {
    return rejectSocket(socket, 503, "Service Unavailable: Load balancer is shutting down");
  }

  if ((req.headers.upgrade || "").toLowerCase() !== "websocket") {
    return rejectSocket(socket, 400, "Only WebSocket upgrades are supported");
  }

  if (isProtectedInternalPath(targetUrl)) {
    record({ requestId, req, backend: null, statusCode: 403, startTime, error: "Access denied to internal endpoint" });
    return rejectSocket(socket, 403, "Access denied: internal path is protected");
  }

  if (rateLimiter.getSettings().enabled) {
    const verdict = await rateLimiter.consume(clientIp || "unknown");
    if (!verdict.allowed) {
      const retryAfter = Math.max(1, Math.ceil(verdict.retryAfterMs / 1000));
      metricsService.recordRequest({
        requestId,
        method: "GET",
        path: targetUrl,
        serverId: null,
        port: null,
        statusCode: 429,
        responseTimeMs: performance.now() - startTime,
        success: false,
        error: "Rate limit exceeded",
        retries: 0,
        rateLimited: true
      });
      return rejectSocket(socket, 429, "Too Many Requests: rate limit exceeded", { "retry-after": retryAfter });
    }
  }

  const maxRetries = config.retry?.maxRetries ?? 2;
  const handshakeTimeoutMs = config.proxy?.timeoutMs || 10000;
  const attempted = new Set();
  let attempt = 0;

  const dispatch = () => {
    if (socket.destroyed) return;
    const decision = routeRuleEngine.resolveRoute(req, serverPool, {
      clientIp,
      url: targetUrl,
      method: "GET",
      headers: req.headers,
      excludeServerIds: attempted
    });
    const backend = decision.backend;

    if (!backend) {
      const statusCode = attempt > 0 ? 502 : 503;
      const message =
        attempt > 0 ? "Bad Gateway: all WebSocket backends failed" : "No healthy backend servers available";
      record({ requestId, req, backend: null, statusCode, startTime, error: message, retries: attempt });
      return rejectSocket(socket, statusCode, message);
    }
    attempted.add(backend.server_id);
    if (backend.circuitBreaker && !backend.circuitBreaker.allowRequest()) return dispatch();

    const headers = filterHeaders(req.headers);
    Object.assign(headers, {
      host: `${backend.host}:${backend.port}`,
      connection: "Upgrade",
      upgrade: req.headers.upgrade,
      "x-request-id": requestId,
      "x-forwarded-for": req.headers["x-forwarded-for"] ? `${req.headers["x-forwarded-for"]}, ${clientIp}` : clientIp,
      "x-forwarded-proto": "http",
      "x-forwarded-host": req.headers.host || ""
    });

    let connected = false;
    let settled = false;
    const upstream = http.request({
      hostname: backend.host,
      port: backend.port,
      path: targetUrl,
      method: "GET",
      headers,
      agent: false, // never put an upgraded socket back into the keep-alive pool
      lookup: safeLookup,
      timeout: handshakeTimeoutMs
    });

    upstream.on("socket", (s) => {
      if (s.connecting) s.once("connect", () => (connected = true));
      else connected = true;
    });

    // Client gave up during the handshake
    const onClientGone = () => {
      if (!settled) {
        settled = true;
        backend.circuitBreaker?.releaseProbe();
        upstream.destroy();
      }
    };
    socket.once("close", onClientGone);

    upstream.on("timeout", () => upstream.destroy(new Error("GATEWAY_TIMEOUT")));

    upstream.on("upgrade", (upRes, upSocket, upHead) => {
      settled = true;
      socket.off("close", onClientGone);
      backend.circuitBreaker?.recordSuccess();

      const outHeaders = filterHeaders(upRes.headers);
      Object.assign(outHeaders, {
        connection: "Upgrade",
        upgrade: upRes.headers.upgrade || "websocket",
        "x-request-id": requestId,
        "x-served-by": backend.server_id,
        "x-target-group": decision.targetGroup,
        "x-lb-instance": config.instanceId
      });
      if (decision.matchedRule && /^[\w.-]{1,64}$/.test(decision.matchedRule.id)) {
        outHeaders["x-matched-rule"] = decision.matchedRule.id;
      }
      if (decision.canary) outHeaders["x-canary"] = decision.canary;
      if (decision.cookieToSet) {
        const existing = outHeaders["set-cookie"];
        outHeaders["set-cookie"] = [...(existing ? [].concat(existing) : []), decision.cookieToSet.header];
      }

      socket.write(["HTTP/1.1 101 Switching Protocols", ...headerLines(outHeaders), "", ""].join("\r\n"));
      if (upHead?.length) socket.write(upHead);
      if (head?.length) upSocket.write(head);

      upSocket.setTimeout(0);
      socket.setTimeout(0);
      upSocket.setNoDelay(true);
      socket.setNoDelay(true);

      const unregister = streamRegistry.register("websocket", backend.server_id, () => {
        upSocket.destroy();
        socket.destroy();
      });
      const teardown = () => {
        unregister();
        upSocket.destroy();
        socket.destroy();
      };
      upSocket.on("error", teardown);
      socket.on("error", teardown);
      upSocket.on("close", teardown);
      socket.on("close", teardown);
      // Server-side sockets allow half-open connections, so a peer's FIN alone would
      // never emit "close": a WebSocket has no use for half-close, tear down on "end".
      upSocket.on("end", teardown);
      socket.on("end", teardown);
      upSocket.pipe(socket);
      socket.pipe(upSocket);

      record({ requestId, req, backend, statusCode: 101, startTime, retries: attempt });
      console.log(`[LB] [${requestId}] WS ${targetUrl} -> ${backend.server_id}:${backend.port} [101] tunnel opened`);
    });

    // Backend refused the upgrade: relay its response verbatim
    upstream.on("response", (upRes) => {
      settled = true;
      socket.off("close", onClientGone);
      if (upRes.statusCode >= 500) backend.circuitBreaker?.recordFailure();
      else backend.circuitBreaker?.recordSuccess();

      const outHeaders = filterHeaders(upRes.headers);
      outHeaders["x-served-by"] = backend.server_id;
      outHeaders["x-request-id"] = requestId;
      outHeaders.connection = "close";
      socket.write(
        [`HTTP/1.1 ${upRes.statusCode} ${upRes.statusMessage || ""}`, ...headerLines(outHeaders), "", ""].join("\r\n")
      );
      upRes.pipe(socket);
      record({
        requestId,
        req,
        backend,
        statusCode: upRes.statusCode,
        startTime,
        error: `Backend refused upgrade (${upRes.statusCode})`,
        retries: attempt
      });
    });

    upstream.on("error", (err) => {
      if (settled) return;
      settled = true;
      socket.off("close", onClientGone);
      backend.circuitBreaker?.recordFailure();

      // Only retry if the backend never saw the handshake
      const alternates = serverPool.getEligibleServers({ excludeServerIds: attempted }).length > 0;
      if (!connected && attempt < maxRetries && alternates) {
        attempt++;
        metricsService.recordRetry();
        return dispatch();
      }
      const statusCode = err.message === "GATEWAY_TIMEOUT" ? 504 : 502;
      record({ requestId, req, backend, statusCode, startTime, error: err.message, retries: attempt });
      rejectSocket(socket, statusCode, `WebSocket upgrade to ${backend.server_id} failed`);
    });

    upstream.end();
  };

  dispatch();
}

/** Registers WebSocket proxying on an HTTP server. */
export function attachUpgradeHandler(server) {
  server.on("upgrade", (req, socket, head) => {
    handleUpgrade(req, socket, head).catch((err) => {
      console.error("[LB] Upgrade handling failed:", err);
      rejectSocket(socket, 500, "Internal Server Error");
    });
  });
}
