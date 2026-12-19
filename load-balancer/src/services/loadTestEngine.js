import { INTERNAL_TRAFFIC_HEADER, INTERNAL_TRAFFIC_TOKEN } from "../utils/internalToken.js";
import http from "node:http";
import crypto from "node:crypto";
import { performance } from "node:perf_hooks";
import { config } from "../config/servers.js";

const HISTOGRAM_MAX_MS = 10000; // 10 seconds max resolution in 1ms bins

/**
 * Calculates a specific percentile from a frequency histogram array.
 * @param {Uint32Array} histogram
 * @param {number} totalCount
 * @param {number} percentile (e.g. 0.50, 0.95, 0.99)
 * @returns {number} Latency in milliseconds
 */
function calculatePercentile(histogram, totalCount, percentile) {
  if (totalCount === 0) return 0;
  const target = Math.ceil(totalCount * percentile);
  let count = 0;
  for (let i = 0; i <= HISTOGRAM_MAX_MS; i++) {
    count += histogram[i];
    if (count >= target) {
      return i;
    }
  }
  return HISTOGRAM_MAX_MS;
}

/**
 * Represents a single load test run.
 */
export class LoadTestRun {
  /**
   * @param {Object} options
   * @param {string} options.testId
   * @param {number} options.totalRequests
   * @param {number} options.concurrency
   * @param {string} [options.method="GET"]
   * @param {string} [options.targetPath="/api/test"]
   * @param {number} [options.targetPort=9000]
   * @param {string} [options.targetHost="127.0.0.1"]
   * @param {Object} [options.headers={}]
   * @param {string|null} [options.body=null]
   * @param {number|null} [options.durationSeconds=null]
   * @param {number} [options.timeoutMs=10000]
   */
  constructor({
    testId,
    totalRequests,
    concurrency,
    method = "GET",
    targetPath = "/api/test",
    targetPort = config.port,
    targetHost = "127.0.0.1",
    headers = {},
    body = null,
    durationSeconds = null,
    timeoutMs = config.loadTest.defaultTimeoutMs
  }) {
    this.testId = testId || `lt-${crypto.randomBytes(6).toString("hex")}`;
    this.totalRequests = totalRequests;
    this.concurrency = concurrency;
    this.method = (method || "GET").toUpperCase();
    this.targetPath = targetPath || "/api/test";
    this.targetPort = targetPort || config.port;
    this.targetHost = targetHost || "127.0.0.1";
    this.headers = headers || {};
    this.body = body;
    this.durationSeconds = durationSeconds;
    this.timeoutMs = timeoutMs;

    // Execution state
    this.status = "idle"; // "idle" | "running" | "completed" | "stopped" | "failed"
    this.startedAt = null;
    this.completedAt = null;
    this.isStopping = false;
    this.stopReason = null;
    this.durationTimer = null;

    // Concurrency tracking
    this.dispatchedCount = 0;
    this.completedRequests = 0;
    this.successfulRequests = 0;
    this.failedRequests = 0;
    this.activeConcurrency = 0;

    // Latency aggregation
    this.totalLatencyMs = 0;
    this.minLatencyMs = null;
    this.maxLatencyMs = null;
    // Constant memory 40KB frequency histogram for percentiles
    this.latencyHistogram = new Uint32Array(HISTOGRAM_MAX_MS + 1);

    // Distribution tracking
    this.statusDistribution = {};
    this.backendDistribution = {};
    this.errorBreakdown = {};
    this.timeoutCount = 0;
    this.generatorErrorCount = 0;

    // Capped recent request sample buffer (max 100 for UI inspection)
    this.recentSamples = [];
    this.maxRecentSamples = 100;

    // Dedicated keep-alive HTTP agent for load testing
    this.agent = null;
    this.activeSockets = new Set();
  }

  /**
   * Returns true if test is actively executing.
   * @returns {boolean}
   */
  isRunning() {
    return this.status === "running";
  }

  /**
   * Starts executing the load test across worker concurrency loops.
   * @returns {Promise<Object>} Final snapshot
   */
  async start() {
    if (this.status !== "idle") {
      throw new Error(`Cannot start test in state '${this.status}'`);
    }

    this.status = "running";
    this.startedAt = new Date().toISOString();
    const startTime = performance.now();

    // Create high-throughput HTTP keep-alive agent tuned to requested concurrency
    this.agent = new http.Agent({
      keepAlive: true,
      maxSockets: this.concurrency,
      maxFreeSockets: this.concurrency,
      timeout: this.timeoutMs
    });

    // Optional duration-based cutoff
    if (this.durationSeconds && this.durationSeconds > 0) {
      this.durationTimer = setTimeout(() => {
        this.stop("DURATION_EXPIRED");
      }, this.durationSeconds * 1000);
    }

    // Spawn C concurrent workers
    const workers = [];
    for (let i = 0; i < this.concurrency; i++) {
      workers.push(this._runWorker(i));
    }

    try {
      await Promise.all(workers);
    } finally {
      if (this.durationTimer) {
        clearTimeout(this.durationTimer);
      }

      if (this.agent) {
        this.agent.destroy();
      }

      this.completedAt = new Date().toISOString();
      if (this.isStopping) {
        this.status = "stopped";
      } else {
        this.status = "completed";
      }
    }

    return this.getSnapshot();
  }

  /**
   * Worker loop that sequentially pulls requests until totalRequests reached or stopped.
   * Memory bounded: only 1 in-flight request per worker.
   * @private
   */
  async _runWorker(workerId) {
    while (!this.isStopping && this.dispatchedCount < this.totalRequests) {
      const requestIndex = this.dispatchedCount++;
      this.activeConcurrency++;

      try {
        await this._executeSingleRequest(requestIndex);
      } catch {
        // Individual request errors handled inside _executeSingleRequest
      } finally {
        this.activeConcurrency--;
      }
    }
  }

  /**
   * Executes a single HTTP request to the target Load Balancer proxy.
   * @private
   */
  _executeSingleRequest(requestIndex) {
    return new Promise((resolve) => {
      const reqStart = performance.now();
      const requestId = `lt-${this.testId}-${requestIndex}`;

      const outgoingHeaders = {
        ...this.headers,
        "x-load-test-id": this.testId,
        // Lets the load balancer's own load tests bypass client rate limiting
        [INTERNAL_TRAFFIC_HEADER]: INTERNAL_TRAFFIC_TOKEN,
        "x-request-id": requestId,
        "user-agent": "nexus-load-generator/1.0"
      };

      let bodyData = null;
      if (this.body && (this.method === "POST" || this.method === "PUT" || this.method === "PATCH")) {
        bodyData = typeof this.body === "string" ? this.body : JSON.stringify(this.body);
        if (!outgoingHeaders["content-type"]) {
          outgoingHeaders["content-type"] = "application/json";
        }
        outgoingHeaders["content-length"] = Buffer.byteLength(bodyData);
      }

      const reqOptions = {
        hostname: this.targetHost,
        port: this.targetPort,
        path: this.targetPath,
        method: this.method,
        headers: outgoingHeaders,
        agent: this.agent,
        timeout: this.timeoutMs
      };

      let finished = false;
      const finishOnce = (err, statusCode = null, backend = null) => {
        if (finished) return;
        finished = true;

        const durationMs = performance.now() - reqStart;
        this._recordResult({
          requestIndex,
          durationMs,
          statusCode,
          backend,
          error: err
        });

        resolve();
      };

      const req = http.request(reqOptions, (res) => {
        const statusCode = res.statusCode;
        const backend = res.headers["x-served-by"] || null;

        // Drain response body stream to free socket
        res.on("data", () => {});
        res.on("end", () => {
          finishOnce(null, statusCode, backend);
        });
      });

      req.on("socket", (sock) => {
        if (!this.activeSockets.has(sock)) {
          this.activeSockets.add(sock);
          sock.once("close", () => {
            this.activeSockets.delete(sock);
          });
        }
      });

      req.on("timeout", () => {
        req.destroy(new Error("GATEWAY_TIMEOUT"));
      });

      req.on("error", (err) => {
        finishOnce(err, null, null);
      });

      if (bodyData) {
        req.write(bodyData);
      }
      req.end();
    });
  }

  /**
   * Records metric results for a single completed request.
   * @private
   */
  _recordResult({ requestIndex, durationMs, statusCode, backend, error }) {
    this.completedRequests++;
    this.totalLatencyMs += durationMs;

    // Latency extrema
    if (this.minLatencyMs === null || durationMs < this.minLatencyMs) {
      this.minLatencyMs = durationMs;
    }
    if (this.maxLatencyMs === null || durationMs > this.maxLatencyMs) {
      this.maxLatencyMs = durationMs;
    }

    // Fixed-memory frequency histogram bucket
    const bin = Math.min(HISTOGRAM_MAX_MS, Math.max(0, Math.round(durationMs)));
    this.latencyHistogram[bin]++;

    let isSuccess = false;

    if (error) {
      this.failedRequests++;
      const isTimeout =
        error.message === "GATEWAY_TIMEOUT" ||
        error.code === "ETIMEDOUT" ||
        error.code === "ESOCKETTIMEDOUT";

      if (isTimeout) {
        this.timeoutCount++;
        this.errorBreakdown["TIMEOUT"] = (this.errorBreakdown["TIMEOUT"] || 0) + 1;
      } else {
        this.generatorErrorCount++;
        const errKey = `GENERATOR_ERROR: ${error.code || error.message || "UNKNOWN"}`;
        this.errorBreakdown[errKey] = (this.errorBreakdown[errKey] || 0) + 1;
      }
    } else if (statusCode) {
      const codeStr = String(statusCode);
      this.statusDistribution[codeStr] = (this.statusDistribution[codeStr] || 0) + 1;

      if (statusCode >= 200 && statusCode < 400) {
        isSuccess = true;
        this.successfulRequests++;
      } else {
        this.failedRequests++;
        const errKey = `HTTP_${statusCode}`;
        this.errorBreakdown[errKey] = (this.errorBreakdown[errKey] || 0) + 1;
      }

      if (backend) {
        this.backendDistribution[backend] = (this.backendDistribution[backend] || 0) + 1;
      }
    }

    // Keep sample in capped ring buffer
    if (this.recentSamples.length < this.maxRecentSamples) {
      this.recentSamples.push({
        index: requestIndex,
        latencyMs: Number(durationMs.toFixed(2)),
        statusCode,
        backend,
        success: isSuccess,
        error: error ? error.message : null
      });
    }
  }

  /**
   * Immediately aborts the running test and halts in-flight sockets.
   * @param {string} [reason="USER_STOPPED"]
   */
  stop(reason = "USER_STOPPED") {
    if (this.status !== "running" && this.status !== "idle") {
      return;
    }

    this.isStopping = true;
    this.stopReason = reason;

    if (this.durationTimer) {
      clearTimeout(this.durationTimer);
    }

    // Abort all active sockets
    for (const socket of this.activeSockets) {
      try {
        socket.destroy();
      } catch {}
    }
    this.activeSockets.clear();

    if (this.agent) {
      try {
        this.agent.destroy();
      } catch {}
    }

    this.status = "stopped";
    this.completedAt = new Date().toISOString();
  }

  /**
   * Generates a snapshot of the current metrics, progress, and status.
   * @returns {Object}
   */
  getSnapshot() {
    const now = performance.now();
    const elapsedMs = this.startedAt
      ? (this.completedAt ? new Date(this.completedAt).getTime() - new Date(this.startedAt).getTime() : Date.now() - new Date(this.startedAt).getTime())
      : 0;

    const elapsedSeconds = elapsedMs > 0 ? elapsedMs / 1000 : 0;
    const rps =
      elapsedSeconds > 0
        ? Number((this.completedRequests / elapsedSeconds).toFixed(2))
        : 0;

    const avgLatency =
      this.completedRequests > 0
        ? Number((this.totalLatencyMs / this.completedRequests).toFixed(2))
        : 0;

    const p50 = calculatePercentile(this.latencyHistogram, this.completedRequests, 0.5);
    const p95 = calculatePercentile(this.latencyHistogram, this.completedRequests, 0.95);
    const p99 = calculatePercentile(this.latencyHistogram, this.completedRequests, 0.99);

    const remainingRequests = Math.max(0, this.totalRequests - this.completedRequests);
    const percentComplete =
      this.totalRequests > 0
        ? Number(((this.completedRequests / this.totalRequests) * 100).toFixed(1))
        : 0;

    const estimatedRemainingTimeMs =
      rps > 0 && remainingRequests > 0
        ? Number(((remainingRequests / rps) * 1000).toFixed(0))
        : 0;

    return {
      testId: this.testId,
      status: this.status,
      stopReason: this.stopReason,
      config: {
        totalRequests: this.totalRequests,
        concurrency: this.concurrency,
        method: this.method,
        targetPath: this.targetPath,
        durationSeconds: this.durationSeconds,
        timeoutMs: this.timeoutMs
      },
      progress: {
        totalRequests: this.totalRequests,
        completedRequests: this.completedRequests,
        remainingRequests,
        percentComplete,
        activeConcurrency: this.activeConcurrency,
        elapsedTimeMs: Number(elapsedMs.toFixed(1)),
        estimatedRemainingTimeMs
      },
      metrics: {
        totalRequests: this.totalRequests,
        completedRequests: this.completedRequests,
        successfulRequests: this.successfulRequests,
        failedRequests: this.failedRequests,
        requestsPerSecond: rps,
        averageLatencyMs: avgLatency,
        minLatencyMs: this.minLatencyMs !== null ? Number(this.minLatencyMs.toFixed(2)) : 0,
        maxLatencyMs: this.maxLatencyMs !== null ? Number(this.maxLatencyMs.toFixed(2)) : 0,
        p50LatencyMs: p50,
        p95LatencyMs: p95,
        p99LatencyMs: p99,
        timeoutCount: this.timeoutCount,
        generatorErrorCount: this.generatorErrorCount,
        errorCount: this.failedRequests,
        statusDistribution: { ...this.statusDistribution },
        backendDistribution: { ...this.backendDistribution },
        errorBreakdown: { ...this.errorBreakdown }
      },
      recentSamples: this.recentSamples.slice(-20),
      timestamps: {
        startedAt: this.startedAt,
        completedAt: this.completedAt
      }
    };
  }
}

/**
 * Singleton Load Testing Engine managing lifecycle, single-active-test lock,
 * and test run retention.
 */
class LoadTestEngine {
  constructor() {
    /** @type {LoadTestRun|null} */
    this.activeTest = null;
    /** @type {Map<string, LoadTestRun>} */
    this.tests = new Map();
    this.historyLimit = 20;
  }

  /**
   * Validates test parameters according to configured safety bounds.
   * @param {Object} params
   * @returns {{ valid: boolean, error?: string, sanitized?: Object }}
   */
  validateConfig(params = {}) {
    const totalRequests = parseInt(params.totalRequests, 10);
    if (isNaN(totalRequests) || totalRequests < 1) {
      return {
        valid: false,
        error: "Field 'totalRequests' must be a positive integer greater than or equal to 1"
      };
    }
    if (totalRequests > config.loadTest.maxRequests) {
      return {
        valid: false,
        error: `Field 'totalRequests' exceeds maximum configured limit of ${config.loadTest.maxRequests}`
      };
    }

    const concurrency =
      params.concurrency !== undefined ? parseInt(params.concurrency, 10) : 10;
    if (isNaN(concurrency) || concurrency < 1) {
      return {
        valid: false,
        error: "Field 'concurrency' must be a positive integer greater than or equal to 1"
      };
    }
    if (concurrency > config.loadTest.maxConcurrency) {
      return {
        valid: false,
        error: `Field 'concurrency' exceeds maximum configured limit of ${config.loadTest.maxConcurrency}`
      };
    }

    const method = (params.method || "GET").toString().toUpperCase();
    const validMethods = new Set(["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD"]);
    if (!validMethods.has(method)) {
      return {
        valid: false,
        error: `HTTP method '${method}' is not supported for load testing`
      };
    }

    let targetPath = (params.targetPath || "/api/test").toString().trim();
    if (!targetPath.startsWith("/")) {
      return {
        valid: false,
        error: "Field 'targetPath' must start with a leading slash ('/')"
      };
    }
    // Block internal routes directly
    if (targetPath.startsWith("/_")) {
      return {
        valid: false,
        error: "Access denied: target path cannot target internal endpoints ('/_*')"
      };
    }

    let durationSeconds = null;
    if (params.durationSeconds !== undefined && params.durationSeconds !== null) {
      durationSeconds = parseInt(params.durationSeconds, 10);
      if (isNaN(durationSeconds) || durationSeconds < 1) {
        return {
          valid: false,
          error: "Field 'durationSeconds' must be a positive integer"
        };
      }
      if (durationSeconds > config.loadTest.maxDurationSeconds) {
        return {
          valid: false,
          error: `Field 'durationSeconds' exceeds maximum allowed limit of ${config.loadTest.maxDurationSeconds}s`
        };
      }
    }

    return {
      valid: true,
      sanitized: {
        totalRequests,
        concurrency,
        method,
        targetPath,
        headers: typeof params.headers === "object" && params.headers !== null ? params.headers : {},
        body: params.body !== undefined ? params.body : null,
        durationSeconds
      }
    };
  }

  /**
   * Spawns and asynchronously begins a new load test.
   * Enforces single-test lock (returns error if a test is already running).
   * @param {Object} params
   * @returns {LoadTestRun}
   */
  startTest(params) {
    if (this.activeTest && this.activeTest.isRunning()) {
      const err = new Error(
        `A load test ('${this.activeTest.testId}') is already in progress. Stop or wait for it to complete.`
      );
      err.code = "TEST_ALREADY_RUNNING";
      throw err;
    }

    const validation = this.validateConfig(params);
    if (!validation.valid) {
      const err = new Error(validation.error);
      err.code = "INVALID_CONFIG";
      throw err;
    }

    const testRun = new LoadTestRun({
      ...validation.sanitized,
      targetPort: config.port,
      targetHost: "127.0.0.1"
    });

    this.activeTest = testRun;
    this.tests.set(testRun.testId, testRun);

    // Evict oldest tests if history limit exceeded
    if (this.tests.size > this.historyLimit) {
      const oldestKey = this.tests.keys().next().value;
      if (oldestKey && oldestKey !== testRun.testId) {
        this.tests.delete(oldestKey);
      }
    }

    // Launch worker execution asynchronously in background
    testRun
      .start()
      .catch((err) => {
        console.error(`[LoadTestEngine] Error running test '${testRun.testId}':`, err);
      })
      // Lets the control plane keep finished tests across restarts
      .finally(() => this.onTestFinished?.(testRun.getSnapshot()));

    return testRun;
  }

  /**
   * Retrieves snapshot of test by ID.
   * @param {string} testId
   * @returns {Object|null}
   */
  getTestSnapshot(testId) {
    const test = this.tests.get(testId);
    return test ? test.getSnapshot() : null;
  }

  /**
   * Halts a running test.
   * @param {string} testId
   * @param {string} [reason="USER_STOPPED"]
   * @returns {Object|null}
   */
  stopTest(testId, reason = "USER_STOPPED") {
    const test = this.tests.get(testId);
    if (!test) return null;

    test.stop(reason);
    return test.getSnapshot();
  }

  /**
   * Returns list of recent test runs.
   * @returns {Array<Object>}
   */
  getHistory() {
    const list = [];
    for (const test of this.tests.values()) {
      list.push(test.getSnapshot());
    }
    // Sort descending by start time
    return list.sort((a, b) => {
      const ta = a.timestamps.startedAt ? new Date(a.timestamps.startedAt).getTime() : 0;
      const tb = b.timestamps.startedAt ? new Date(b.timestamps.startedAt).getTime() : 0;
      return tb - ta;
    });
  }

  /**
   * Returns the currently active test, if any.
   * @returns {Object|null}
   */
  getActiveTestSnapshot() {
    return this.activeTest ? this.activeTest.getSnapshot() : null;
  }
}

export const loadTestEngine = new LoadTestEngine();
