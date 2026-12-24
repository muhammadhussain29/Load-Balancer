import http from "node:http";
import { pipeline } from "node:stream";
import crypto from "node:crypto";
import { performance } from "node:perf_hooks";
import { config } from "../config/servers.js";
import { serverPool } from "../core/serverPool.js";
import { strategyManager } from "../strategies/strategyManager.js";
import { metricsService } from "../services/metricsService.js";
import { shutdownManager } from "../core/shutdownManager.js";
import { isProtectedInternalPath } from "../utils/pathSecurity.js";
import { errorResponse } from "../utils/response.js";
import { routeRuleEngine } from "../routing/routeRuleEngine.js";
import { INTERNAL_TRAFFIC_HEADER } from "../utils/internalToken.js";
import { retryBudget, retryDelayMs } from "./retryBudget.js";
import { safeLookup } from "../utils/ssrfValidator.js";
import { ReplayableBody } from "./replayableBody.js";
import { streamRegistry } from "./streamRegistry.js";

// Standard HTTP hop-by-hop headers that should not be forwarded
const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade"
]);

// Sensitive management headers that must never leak from proxy to backends
const SENSITIVE_FORWARD_HEADERS = new Set(["x-api-key", INTERNAL_TRAFFIC_HEADER]);

/**
 * Dedicated keep-alive HTTP Agent for proxying to backend servers.
 * Implements persistent connection pooling, socket limits, and idle recycling.
 */
export const proxyAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: config.connection?.proxyKeepAliveMsecs || 5000,
  maxSockets: config.connection?.proxyMaxSockets || 100,
  maxFreeSockets: config.connection?.proxyMaxFreeSockets || 20,
  timeout: config.proxy?.timeoutMs || 10000
});

/**
 * Separate pool for requests that ask for an event stream (Accept: text/event-stream).
 * A stream holds its socket for minutes; keeping those out of proxyAgent means many open
 * streams to one backend cannot starve its ordinary requests of pooled sockets.
 */
export const streamAgent = new http.Agent({
  keepAlive: false,
  maxSockets: config.connection?.proxyMaxStreamSockets || 1000
});

const wantsEventStream = (req) =>
  typeof req.headers.accept === "string" && req.headers.accept.includes("text/event-stream");

/**
 * Filter hop-by-hop and sensitive headers from an object of headers.
 * Also enforces RFC 7230 §6.1 removal of headers listed in the Connection token.
 *
 * @param {Object} headers
 * @returns {Object}
 */
export function filterHeaders(headers) {
  const result = {};
  const connectionVal = headers["connection"];
  const connectionHopHeaders = new Set();

  if (connectionVal && typeof connectionVal === "string") {
    connectionVal.split(",").forEach((h) => {
      const trimmed = h.trim().toLowerCase();
      if (trimmed) connectionHopHeaders.add(trimmed);
    });
  }

  for (const [key, value] of Object.entries(headers)) {
    const lowerKey = key.toLowerCase();
    if (
      !HOP_BY_HOP_HEADERS.has(lowerKey) &&
      !connectionHopHeaders.has(lowerKey) &&
      !SENSITIVE_FORWARD_HEADERS.has(lowerKey)
    ) {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Determines whether an error is eligible for a safe retry.
 * (A body that could not be fully buffered is never retried.)
 *
 * Retry Policy:
 * 1. Never retry if response headers have already been sent to client (headersSent === true).
 * 2. If the connection was never established (!connected, e.g. ECONNREFUSED, connect timeout),
 *    the request was never received upstream. Safe to retry for ALL methods (including POST).
 * 3. If connected === true (connection was established and data was sent):
 *    - Safe for idempotent methods: GET, HEAD, PUT, DELETE, OPTIONS (RFC 7231 §4.2).
 *    - UNSAFE for non-idempotent methods: POST, PATCH (due to uncertain upstream mutation).
 *
 * @param {Object} params
 * @param {Error} params.err
 * @param {string} params.method
 * @param {boolean} params.connected
 * @param {boolean} params.headersSent
 * @returns {boolean}
 */
export function isIdempotent(method) {
  const upperMethod = (method || "GET").toUpperCase();
  return (
    config.retry?.idempotentMethods?.includes(upperMethod) ??
    ["GET", "HEAD", "PUT", "DELETE", "OPTIONS"].includes(upperMethod)
  );
}

export function isRetryableError({ err, method, connected, headersSent, bodyReplayable = true }) {
  if (headersSent) {
    return false;
  }

  // A body that outgrew the replay buffer cannot be re-sent intact (B4)
  if (!bodyReplayable) {
    return false;
  }

  const idempotent = isIdempotent(method);

  // Connection was never established (upstream never processed any byte)
  if (!connected) {
    return true;
  }

  // Connection established but dropped/timed out in-flight: only idempotent methods are safe
  return idempotent;
}

/**
 * Decides whether an upstream response status should be retried on another backend (B6):
 * only configured statuses (default 502/503), idempotent methods and replayable bodies.
 */
export function isRetryableStatus({ statusCode, method, bodyReplayable }) {
  return (
    bodyReplayable &&
    isIdempotent(method) &&
    (config.retry?.retryableStatusCodes || [502, 503]).includes(statusCode)
  );
}

const isEventStream = (headers) =>
  String(headers["content-type"] || "").toLowerCase().startsWith("text/event-stream");

/**
 * HTTP Reverse Proxy Handler with:
 * - Graceful Shutdown Guard
 * - Circuit Breaker Feedback
 * - Safe Retries with Alternate Backend Selection (connection errors and 502/503)
 * - Streaming request bodies with a bounded replay buffer and a 413 size cap
 * - Unbuffered, timeout-free Server-Sent Events
 * - Native HTTP Streaming & Keep-Alive Connection Pooling
 */
export function handleProxyRequest(req, res) {
  const startTime = performance.now();
  const requestId = req.headers["x-request-id"] || crypto.randomUUID();

  // Set request ID on outgoing response header immediately
  res.setHeader("x-request-id", requestId);

  // 0. Graceful Shutdown Guard: Reject new traffic if load balancer is shutting down
  if (shutdownManager.isShuttingDown) {
    res.setHeader("Connection", "close");
    return errorResponse(res, "Service Unavailable: Load balancer is shutting down", 503);
  }

  shutdownManager.incrementInFlight();
  let inFlightDecremented = false;
  const decrementInFlightOnce = () => {
    if (!inFlightDecremented) {
      inFlightDecremented = true;
      shutdownManager.decrementInFlight();
    }
  };

  res.once("close", decrementInFlightOnce);
  res.once("finish", decrementInFlightOnce);

  // 1. Security Route Guard: Block protected internal endpoints (e.g. /_simulation)
  const targetUrl = req.originalUrl || req.url || "";
  if (isProtectedInternalPath(targetUrl)) {
    const duration = performance.now() - startTime;
    const statusCode = 403;

    metricsService.recordRequest({
      requestId,
      method: req.method,
      path: targetUrl,
      internal: Boolean(req.lbInternal),
      serverId: null,
      port: null,
      statusCode,
      responseTimeMs: duration,
      success: false,
      error: "Access denied to internal endpoint",
      retries: 0
    });

    console.warn(
      `[LB] [${requestId}] ${req.method} ${targetUrl} -> 403 Forbidden (Blocked access to internal endpoint)`
    );

    return errorResponse(res, "Access denied: internal path is protected", statusCode);
  }

  const clientIp = req.socket.remoteAddress || req.ip;
  const overallTimeoutMs = config.proxy.timeoutMs || 10000;
  const maxRetries = config.retry?.maxRetries ?? 2;
  const attemptedServerIds = new Set();
  let attempt = 0;
  retryBudget.recordRequest();
  let clientGone = false;
  res.once("close", () => {
    clientGone = true;
  });

  /**
   * Schedules the next attempt after a jittered backoff, if the retry budget and the
   * overall deadline allow it. @returns {boolean} whether a retry was scheduled
   */
  const scheduleRetry = (reason) => {
    const delay = retryDelayMs(attempt + 1);
    if (performance.now() - startTime + delay >= overallTimeoutMs - 150) return false;
    if (!retryBudget.tryAcquire()) {
      console.warn(`[LB] [${requestId}] Retry budget exhausted; not retrying (${reason}).`);
      return false;
    }
    attempt++;
    metricsService.recordRetry();
    console.warn(
      `[LB] [${requestId}] ${reason}. Retrying on alternate backend in ${delay}ms (attempt ${attempt}/${maxRetries})...`
    );
    const run = () => {
      if (!clientGone) dispatchAttempt();
    };
    if (delay > 0) setTimeout(run, delay);
    else run();
    return true;
  };

  const maxBodyBytes = config.proxy.maxBodyBytes ?? 10 * 1024 * 1024;
  const rejectTooLarge = () => {
    const statusCode = 413;
    metricsService.recordRequest({
      requestId,
      method: req.method,
      path: targetUrl,
      internal: Boolean(req.lbInternal),
      serverId: null,
      port: null,
      statusCode,
      responseTimeMs: performance.now() - startTime,
      success: false,
      error: "Request body too large",
      retries: 0
    });
    res.setHeader("Connection", "close");
    return res.status(statusCode).json({
      success: false,
      message: `Payload Too Large: request bodies are limited to ${maxBodyBytes} bytes`,
      data: { max_body_bytes: maxBodyBytes }
    });
  };

  const declaredLength = Number(req.headers["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > maxBodyBytes) {
    return rejectTooLarge();
  }

  // Streams the body upstream while retaining up to replayBufferBytes for retries (B4)
  let currentProxyReq = null;
  const body = new ReplayableBody(req, {
    bufferLimit: config.proxy.replayBufferBytes ?? 1024 * 1024,
    maxBytes: maxBodyBytes,
    onTooLarge: () => {
      // Chunked body exceeded the cap mid-stream: abort the upstream attempt
      currentProxyReq?.destroy(new Error("PAYLOAD_TOO_LARGE"));
      if (!res.headersSent) rejectTooLarge();
    }
  });

  /**
   * Dispatches or retries the proxy request against an eligible backend server.
   */
  function dispatchAttempt() {
    const now = performance.now();
    const elapsed = now - startTime;
    const remainingTime = Math.max(100, Math.floor(overallTimeoutMs - elapsed));

    if (elapsed >= overallTimeoutMs) {
      const statusCode = 504;
      metricsService.recordRequest({
        requestId,
        method: req.method,
        path: targetUrl,
      internal: Boolean(req.lbInternal),
        serverId: null,
        port: null,
        statusCode,
        responseTimeMs: elapsed,
        success: false,
        error: "Gateway Timeout: Overall proxy deadline exceeded",
        retries: attempt
      });

      return res.status(statusCode).json({
        success: false,
        message: "Gateway Timeout: Overall proxy timeout exceeded",
        data: null
      });
    }

    // Application-layer routing and session affinity resolution (Step 4)
    const routingDecision = routeRuleEngine.resolveRoute(req, serverPool, {
      clientIp,
      url: targetUrl,
      method: req.method,
      headers: req.headers,
      excludeServerIds: attemptedServerIds
    });

    const backend = routingDecision.backend;

    if (!backend) {
      const statusCode = attempt > 0 ? 502 : 503;
      const message =
        attempt > 0
          ? "Bad Gateway: All alternate retry backends failed or circuit is open"
          : routingDecision.targetGroup === "default"
            ? "No healthy backend servers available"
            : `No healthy backend servers available in group '${routingDecision.targetGroup}'`;

      metricsService.recordRequest({
        requestId,
        method: req.method,
        path: targetUrl,
      internal: Boolean(req.lbInternal),
        serverId: null,
        port: null,
        statusCode,
        responseTimeMs: performance.now() - startTime,
        success: false,
        error: message,
        retries: attempt
      });

      console.warn(`[LB] [${requestId}] ${req.method} ${targetUrl} -> ${statusCode} (${message})`);

      return res.status(statusCode).json({
        success: false,
        message,
        data: null
      });
    }

    attemptedServerIds.add(backend.server_id);

    // Circuit Breaker: acquire dispatch permission exactly once per real upstream attempt.
    // Eligibility filtering is side-effect free, so a HALF_OPEN slot may have been taken
    // concurrently; in that case pick another backend without consuming a retry.
    if (backend.circuitBreaker && !backend.circuitBreaker.allowRequest()) {
      return dispatchAttempt();
    }
    let outcomeRecorded = false;

    serverPool.incrementActiveRequests(backend.server_id);
    let activeDecremented = false;
    const decrementActive = () => {
      if (!activeDecremented) {
        activeDecremented = true;
        serverPool.decrementActiveRequests(backend.server_id);
      }
    };

    // Prepare outgoing headers
    const outgoingHeaders = filterHeaders(req.headers);
    outgoingHeaders["host"] = `${backend.host}:${backend.port}`;
    outgoingHeaders["x-request-id"] = requestId;
    outgoingHeaders["x-forwarded-for"] = req.headers["x-forwarded-for"]
      ? `${req.headers["x-forwarded-for"]}, ${clientIp}`
      : clientIp;
    outgoingHeaders["x-forwarded-proto"] = req.protocol || "http";
    outgoingHeaders["x-forwarded-host"] = req.headers["host"] || `${backend.host}:${backend.port}`;

    const requestOptions = {
      hostname: backend.host,
      port: backend.port,
      path: targetUrl,
      method: req.method,
      headers: outgoingHeaders,
      agent: wantsEventStream(req) ? streamAgent : proxyAgent,
      // Resolved addresses are re-validated on every new connection (DNS rebinding)
      lookup: safeLookup,
      timeout: remainingTime
    };

    let hasResponded = false;
    let connected = false;
    let streaming = false;

    // Hard deadline timer for this specific attempt
    const attemptTimer = setTimeout(() => {
      if (!hasResponded) {
        proxyReq.destroy(new Error("GATEWAY_TIMEOUT"));
      }
    }, remainingTime);

    const clearAttemptTimer = () => {
      clearTimeout(attemptTimer);
    };

    const proxyReq = http.request(requestOptions, (backendRes) => {
      clearAttemptTimer();
      decrementActive();
      hasResponded = true;
      body.detach(proxyReq);

      // Circuit Breaker: 5xx upstream responses count as failures (configurable),
      // everything else counts as a healthy response.
      if (backend.circuitBreaker) {
        outcomeRecorded = true;
        const countAsFailure =
          config.circuitBreaker?.countServerErrors !== false && backendRes.statusCode >= 500;
        if (countAsFailure) {
          backend.circuitBreaker.recordFailure();
        } else {
          backend.circuitBreaker.recordSuccess();
        }
      }

      // B6: retry configured 5xx statuses on another backend when it is safe to do so
      const statusCode = backendRes.statusCode;
      if (
        !res.headersSent &&
        isRetryableStatus({ statusCode, method: req.method, bodyReplayable: body.replayable }) &&
        attempt < maxRetries &&
        serverPool.getEligibleServers({ excludeServerIds: attemptedServerIds }).length > 0 &&
        performance.now() - startTime < overallTimeoutMs - 150 &&
        scheduleRetry(`${backend.server_id} answered ${statusCode}`)
      ) {
        backendRes.resume(); // discard this response and free the socket
        return;
      }

      const responseHeaders = filterHeaders(backendRes.headers);
      responseHeaders["x-request-id"] = requestId;
      responseHeaders["x-served-by"] = backend.server_id;
      responseHeaders["x-target-group"] = routingDecision.targetGroup;
      responseHeaders["x-lb-instance"] = config.instanceId;
      if (routingDecision.matchedRule) {
        // Ids are validated on write; guard against legacy stored values anyway
        if (/^[\w.-]{1,64}$/.test(routingDecision.matchedRule.id)) {
          responseHeaders["x-matched-rule"] = routingDecision.matchedRule.id;
        }
      }
      if (routingDecision.canary) {
        responseHeaders["x-canary"] = routingDecision.canary;
      }
      if (routingDecision.affinityStatus !== "disabled") {
        responseHeaders["x-session-affinity"] = routingDecision.affinityStatus;
      }
      if (attempt > 0) {
        responseHeaders["x-retry-count"] = String(attempt);
      }

      // Attach signed session affinity cookie if configured
      if (routingDecision.cookieToSet) {
        const existingSetCookie = responseHeaders["set-cookie"];
        if (existingSetCookie) {
          responseHeaders["set-cookie"] = Array.isArray(existingSetCookie)
            ? [...existingSetCookie, routingDecision.cookieToSet.header]
            : [existingSetCookie, routingDecision.cookieToSet.header];
        } else {
          responseHeaders["set-cookie"] = routingDecision.cookieToSet.header;
        }
      }

      // Server-Sent Events: long-lived, must never be buffered or idle-timed-out
      streaming = isEventStream(backendRes.headers);
      if (streaming) {
        responseHeaders["x-accel-buffering"] = "no";
        responseHeaders["cache-control"] = responseHeaders["cache-control"] || "no-cache";
        proxyReq.setTimeout(0);
        backendRes.socket?.setTimeout(0);
        req.socket?.setTimeout(0);
        req.socket?.setNoDelay(true);
      }

      if (!res.headersSent) {
        res.writeHead(statusCode, responseHeaders);
        if (streaming) res.flushHeaders();
      }

      const recordOutcome = (extra = {}) => {
        const success = statusCode >= 200 && statusCode < 400;
        metricsService.recordRequest({
          requestId,
          method: req.method,
          path: targetUrl,
      internal: Boolean(req.lbInternal),
          serverId: backend.server_id,
          port: backend.port,
          statusCode,
          responseTimeMs: performance.now() - startTime,
          success,
          error: success ? null : `Backend returned status ${statusCode}`,
          retries: attempt,
          cacheStatus: backendRes.headers["x-cache"] || null,
          ...extra
        });
      };

      if (streaming) {
        // Record at time-to-first-byte so hour-long streams don't distort latency stats
        recordOutcome({ streaming: true });
        const unregister = streamRegistry.register("sse", backend.server_id, () => {
          backendRes.destroy();
          res.destroy();
        });
        res.once("close", unregister);
        console.log(
          `[LB] [${requestId}] ${req.method} ${targetUrl} -> ${backend.server_id}:${backend.port} [${statusCode}] SSE stream opened`
        );
      }

      // Stream the body; if the backend dies mid-response the client connection is
      // destroyed (instead of hanging), and a client abort tears down the upstream.
      pipeline(backendRes, res, (err) => {
        if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE") {
          console.warn(`[LB] [${requestId}] Response stream from ${backend.server_id} failed: ${err.message}`);
        }
      });

      backendRes.on("end", () => {
        if (streaming) return;
        const duration = performance.now() - startTime;
        recordOutcome();

        console.log(
          `[LB] [${requestId}] ${req.method} ${targetUrl} -> ${backend.server_id}:${backend.port} [${statusCode}] (${duration.toFixed(1)}ms, retries: ${attempt})`
        );
      });
    });

    // Track when TCP connection is successfully established
    proxyReq.on("socket", (sock) => {
      if (sock.connecting) {
        sock.once("connect", () => {
          connected = true;
        });
      } else {
        // Reused keep-alive socket is already connected
        connected = true;
      }
    });

    // Handle client abort (client socket closed before we produced a response)
    const onClientClose = () => {
      if (res.writableFinished) return;
      clearAttemptTimer();
      decrementActive();
      if (!hasResponded) {
        if (!outcomeRecorded && backend.circuitBreaker) {
          backend.circuitBreaker.releaseProbe();
        }
        proxyReq.destroy();
      }
    };
    res.once("close", onClientClose);

    // Handle timeout
    proxyReq.on("timeout", () => {
      proxyReq.destroy(new Error("GATEWAY_TIMEOUT"));
    });

    // Handle error & evaluate safe retry
    proxyReq.on("error", (err) => {
      clearAttemptTimer();
      decrementActive();
      body.detach(proxyReq);
      if (err.message === "PAYLOAD_TOO_LARGE") return; // 413 already sent

      if (hasResponded || res.headersSent) return;

      // Circuit Breaker: Record failure for this backend instance
      if (backend.circuitBreaker && !outcomeRecorded) {
        outcomeRecorded = true;
        backend.circuitBreaker.recordFailure();
      }

      const retryEligible = isRetryableError({
        err,
        method: req.method,
        connected,
        headersSent: res.headersSent,
        bodyReplayable: body.replayable
      });

      const hasAlternate =
        serverPool.getEligibleServers({ excludeServerIds: attemptedServerIds }).length > 0;
      const budgetRemaining = performance.now() - startTime < overallTimeoutMs - 150;

      if (
        retryEligible &&
        attempt < maxRetries &&
        hasAlternate &&
        budgetRemaining &&
        scheduleRetry(`Error proxying to ${backend.server_id}: ${err.message}`)
      ) {
        return;
      }

      // No retry possible: finalize error response
      hasResponded = true;
      const duration = performance.now() - startTime;
      const isTimeout = err.message === "GATEWAY_TIMEOUT" || err.code === "ETIMEDOUT";
      const statusCode = isTimeout ? 504 : 502;
      const message = isTimeout
        ? "Gateway Timeout: Backend server did not respond within configured timeout"
        : `Bad Gateway: Failed to connect to backend server (${backend.server_id})`;

      metricsService.recordRequest({
        requestId,
        method: req.method,
        path: targetUrl,
      internal: Boolean(req.lbInternal),
        serverId: backend.server_id,
        port: backend.port,
        statusCode,
        responseTimeMs: duration,
        success: false,
        error: err.message,
        retries: attempt
      });

      console.error(
        `[LB] [${requestId}] Error proxying to ${backend.server_id}:${backend.port}: ${err.message} [${statusCode}] (retries: ${attempt})`
      );

      res.status(statusCode).json({
        success: false,
        message,
        data: null
      });
    });

    // Send the (replayed and/or still streaming) request body upstream
    currentProxyReq = proxyReq;
    body.pipeTo(proxyReq);
  }

  // Kick off initial dispatch attempt
  dispatchAttempt();
}
