import { config } from "../config/servers.js";
import { serverPool } from "../core/serverPool.js";
import { strategyManager } from "../strategies/strategyManager.js";

/**
 * In-memory Metrics and Request History Service.
 * Collects real-time statistics for load balancer operations.
 */
class MetricsService {
  constructor(historyLimit = config.metrics.requestHistoryLimit) {
    this.historyLimit = historyLimit;
    this.totalRequests = 0;
    this.successfulRequests = 0;
    this.failedRequests = 0;
    this.totalRetries = 0;
    this.rateLimitedRequests = 0;
    // Backend cache outcomes observed on proxied responses (X-Cache header)
    this.cache = { hits: 0, misses: 0, bypass: 0 };
    this.totalResponseTime = 0;
    this.minResponseTime = null;
    this.maxResponseTime = null;
    this.serverStats = new Map();
    this.recentRequests = [];
    this.timeBuckets = [];
    this.maxTimeBuckets = 30;
    this.bucketIntervalMs = 5000; // 5-second time window per aggregation bucket
  }

  /**
   * Initializes or returns server stats entry.
   * @private
   */
  _getServerStats(serverId) {
    if (!this.serverStats.has(serverId)) {
      this.serverStats.set(serverId, {
        totalRequests: 0,
        successfulRequests: 0,
        failedRequests: 0,
        totalResponseTime: 0,
        minResponseTime: null,
        maxResponseTime: null
      });
    }
    return this.serverStats.get(serverId);
  }

  /**
   * Records a proxy request lifecycle event.
   * @param {Object} entry
   * @param {string} entry.requestId
   * @param {string} entry.timestamp
   * @param {string} entry.method
   * @param {string} entry.path
   * @param {string|null} entry.serverId
   * @param {number|null} entry.port
   * @param {number} entry.statusCode
   * @param {number} entry.responseTimeMs
   * @param {boolean} entry.success
   * @param {string|null} entry.error
   */
  recordRequest({
    requestId,
    timestamp = new Date().toISOString(),
    method,
    path,
    serverId = null,
    port = null,
    statusCode,
    responseTimeMs = 0,
    success,
    error = null,
    retries = 0,
    rateLimited = false,
    cacheStatus = null,
    streaming = false
  }) {
    this.totalRequests += 1;
    // Rejections by policy are tracked separately and are not counted as failures
    if (rateLimited) this.rateLimitedRequests += 1;
    const cache = typeof cacheStatus === "string" ? cacheStatus.toUpperCase() : null;
    if (cache === "HIT") this.cache.hits += 1;
    else if (cache === "MISS") this.cache.misses += 1;
    else if (cache === "BYPASS") this.cache.bypass += 1;

    if (success) {
      this.successfulRequests += 1;
    } else if (!rateLimited) {
      this.failedRequests += 1;
    }

    this.totalResponseTime += responseTimeMs;

    if (this.minResponseTime === null || responseTimeMs < this.minResponseTime) {
      this.minResponseTime = responseTimeMs;
    }
    if (this.maxResponseTime === null || responseTimeMs > this.maxResponseTime) {
      this.maxResponseTime = responseTimeMs;
    }

    if (serverId) {
      const stats = this._getServerStats(serverId);
      stats.totalRequests += 1;
      if (success) {
        stats.successfulRequests += 1;
      } else {
        stats.failedRequests += 1;
      }
      stats.totalResponseTime += responseTimeMs;
      if (stats.minResponseTime === null || responseTimeMs < stats.minResponseTime) {
        stats.minResponseTime = responseTimeMs;
      }
      if (stats.maxResponseTime === null || responseTimeMs > stats.maxResponseTime) {
        stats.maxResponseTime = responseTimeMs;
      }
    }

    // Add to recent request history (newest first)
    const logItem = {
      request_id: requestId,
      timestamp,
      method,
      path,
      selected_backend: serverId,
      backend_port: port,
      status_code: statusCode,
      response_time_ms: Number(responseTimeMs.toFixed(2)),
      success,
      error,
      retries,
      rate_limited: rateLimited,
      cache_status: cache,
      streaming
    };

    this.recentRequests.unshift(logItem);

    // Limit memory usage by capping the array
    if (this.recentRequests.length > this.historyLimit) {
      this.recentRequests.length = this.historyLimit;
    }

    // Aggregate into bounded in-memory time buckets (for real time-series charts)
    const reqTime = new Date(timestamp).getTime();
    const bucketTime = Math.floor(reqTime / this.bucketIntervalMs) * this.bucketIntervalMs;
    const timeLabel = new Date(bucketTime).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });

    let currentBucket = this.timeBuckets[this.timeBuckets.length - 1];
    if (!currentBucket || currentBucket.bucket_time !== bucketTime) {
      currentBucket = {
        bucket_time: bucketTime,
        timestamp: new Date(bucketTime).toISOString(),
        time_label: timeLabel,
        total_requests: 0,
        successful_requests: 0,
        failed_requests: 0,
        total_response_time: 0,
        average_response_time: 0,
        min_response_time: null,
        max_response_time: null,
        rate_limited: 0,
        cache_hits: 0,
        cache_misses: 0,
        servers: {}
      };
      this.timeBuckets.push(currentBucket);
      if (this.timeBuckets.length > this.maxTimeBuckets) {
        this.timeBuckets.shift();
      }
    }

    currentBucket.total_requests += 1;
    if (success) {
      currentBucket.successful_requests += 1;
    } else if (!rateLimited) {
      currentBucket.failed_requests += 1;
    }
    currentBucket.total_response_time += responseTimeMs;
    currentBucket.average_response_time = Number(
      (currentBucket.total_response_time / currentBucket.total_requests).toFixed(2)
    );
    if (
      currentBucket.min_response_time === null ||
      responseTimeMs < currentBucket.min_response_time
    ) {
      currentBucket.min_response_time = Number(responseTimeMs.toFixed(2));
    }
    if (
      currentBucket.max_response_time === null ||
      responseTimeMs > currentBucket.max_response_time
    ) {
      currentBucket.max_response_time = Number(responseTimeMs.toFixed(2));
    }

    if (serverId) {
      currentBucket.servers[serverId] = (currentBucket.servers[serverId] || 0) + 1;
    }
    if (rateLimited) currentBucket.rate_limited += 1;
    if (cache === "HIT") currentBucket.cache_hits += 1;
    else if (cache === "MISS") currentBucket.cache_misses += 1;
  }

  /** Hit ratio over cacheable responses (HIT + MISS) seen from backends. */
  getCacheStats() {
    const { hits, misses, bypass } = this.cache;
    const lookups = hits + misses;
    return {
      hits,
      misses,
      bypass,
      hit_rate: lookups > 0 ? Number(((hits / lookups) * 100).toFixed(1)) : 0
    };
  }

  /**
   * Records a proxy retry event.
   */
  recordRetry() {
    this.totalRetries += 1;
  }

  /**
   * Generates overview data for GET /api/dashboard/overview.
   * @param {import('../core/serverPool.js').ServerPool} pool
   */
  getOverview(pool = serverPool) {
    const allServers = pool.getAllServers();
    const activeServers = pool.getEligibleServers();
    const avgResponseTime =
      this.totalRequests > 0
        ? Number((this.totalResponseTime / this.totalRequests).toFixed(2))
        : 0;

    return {
      load_balancer_status: "running",
      algorithm: strategyManager.getActiveAlgorithmId(),
      total_requests: this.totalRequests,
      successful_requests: this.successfulRequests,
      failed_requests: this.failedRequests,
      total_retries: this.totalRetries,
      rate_limited_requests: this.rateLimitedRequests,
      cache: this.getCacheStats(),
      active_servers: activeServers.length,
      total_servers: allServers.length,
      average_response_time: avgResponseTime
    };
  }

  /**
   * Generates server-specific data for GET /api/dashboard/servers.
   * @param {import('../core/serverPool.js').ServerPool} pool
   */
  getServerStats(pool = serverPool) {
    const allServers = pool.getAllServers();
    return allServers.map((server) => {
      const stats = this._getServerStats(server.server_id);
      const avgTime =
        stats.totalRequests > 0
          ? Number((stats.totalResponseTime / stats.totalRequests).toFixed(2))
          : 0;

      return {
        server_id: server.server_id,
        name: server.name || server.server_id,
        host: server.host,
        port: server.port,
        healthy: server.healthy,
        enabled: server.enabled,
        draining: Boolean(server.draining),
        draining_started_at: server.drainingStartedAt || null,
        circuit_breaker: server.circuitBreaker ? server.circuitBreaker.getStatus() : null,
        weight: server.weight || 1,
        active_requests: server.activeRequests || 0,
        simulation: server.simulation || {
          delay: 0,
          failed: false,
          failure_status: 500,
          state: "normal"
        },
        total_requests: stats.totalRequests,
        successful_requests: stats.successfulRequests,
        failed_requests: stats.failedRequests,
        average_response_time: avgTime
      };
    });
  }

  /**
   * Generates detailed metrics for GET /api/dashboard/metrics.
   * @param {import('../core/serverPool.js').ServerPool} pool
   */
  getMetrics(pool = serverPool) {
    const avgResponseTime =
      this.totalRequests > 0
        ? Number((this.totalResponseTime / this.totalRequests).toFixed(2))
        : 0;

    const distribution = {};
    const serverMetrics = {};
    const allServers = pool.getAllServers();

    for (const server of allServers) {
      const stats = this._getServerStats(server.server_id);
      const avgTime =
        stats.totalRequests > 0
          ? Number((stats.totalResponseTime / stats.totalRequests).toFixed(2))
          : 0;

      const percentage =
        this.totalRequests > 0
          ? Number(((stats.totalRequests / this.totalRequests) * 100).toFixed(1))
          : 0;

      distribution[server.server_id] = {
        requests: stats.totalRequests,
        percentage
      };

      serverMetrics[server.server_id] = {
        total_requests: stats.totalRequests,
        successful_requests: stats.successfulRequests,
        failed_requests: stats.failedRequests,
        average_response_time: avgTime,
        min_response_time:
          stats.minResponseTime !== null ? Number(stats.minResponseTime.toFixed(2)) : 0,
        max_response_time:
          stats.maxResponseTime !== null ? Number(stats.maxResponseTime.toFixed(2)) : 0
      };
    }

    return {
      total_requests: this.totalRequests,
      successful_requests: this.successfulRequests,
      failed_requests: this.failedRequests,
      average_response_time: avgResponseTime,
      min_response_time:
        this.minResponseTime !== null ? Number(this.minResponseTime.toFixed(2)) : 0,
      max_response_time:
        this.maxResponseTime !== null ? Number(this.maxResponseTime.toFixed(2)) : 0,
      request_distribution: distribution,
      per_server_metrics: serverMetrics,
      time_series: this.timeBuckets.map((b) => ({
        timestamp: b.timestamp,
        time_label: b.time_label,
        total_requests: b.total_requests,
        successful_requests: b.successful_requests,
        failed_requests: b.failed_requests,
        average_response_time: b.average_response_time,
        min_response_time: b.min_response_time !== null ? b.min_response_time : 0,
        max_response_time: b.max_response_time !== null ? b.max_response_time : 0,
        bucket_time: b.bucket_time,
        rate_limited: b.rate_limited,
        cache_hits: b.cache_hits,
        cache_misses: b.cache_misses,
        // Per-server request counts for this bucket, keyed by server_id (works for any number of servers)
        servers: { ...b.servers }
      }))
    };
  }

  /**
   * Retrieves paginated and filtered recent requests for GET /api/dashboard/requests.
   * @param {Object} query
   * @param {number} [query.page=1]
   * @param {number} [query.limit=20]
   * @param {string} [query.method]
   * @param {string} [query.status]
   * @param {string} [query.serverId]
   * @param {string} [query.search]
   */
  getRecentRequests({ page = 1, limit = 20, method, status, serverId, search } = {}) {
    let filtered = this.recentRequests;

    // Filter by HTTP method (GET, POST, PUT, DELETE, etc.)
    if (method && method.toUpperCase() !== "ALL") {
      const targetMethod = method.toUpperCase();
      filtered = filtered.filter(
        (r) => r.method && r.method.toUpperCase() === targetMethod
      );
    }

    // Filter by status (success, failed, or specific status code)
    if (status && status.toUpperCase() !== "ALL") {
      const targetStatus = status.toLowerCase();
      if (targetStatus === "success") {
        filtered = filtered.filter((r) => r.success === true);
      } else if (targetStatus === "failed") {
        filtered = filtered.filter((r) => r.success === false);
      } else if (!isNaN(Number(status))) {
        const code = Number(status);
        filtered = filtered.filter((r) => r.status_code === code);
      }
    }

    // Filter by backend serverId
    if (serverId && serverId.toUpperCase() !== "ALL") {
      filtered = filtered.filter((r) => r.selected_backend === serverId);
    }

    // Search by request_id or path substring (case-insensitive)
    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      filtered = filtered.filter(
        (r) =>
          (r.request_id && r.request_id.toLowerCase().includes(q)) ||
          (r.path && r.path.toLowerCase().includes(q))
      );
    }

    const parsedPage = Math.max(1, parseInt(page, 10) || 1);
    const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));

    const total = filtered.length;
    const totalPages = Math.ceil(total / parsedLimit) || 1;
    const startIndex = (parsedPage - 1) * parsedLimit;
    const items = filtered.slice(startIndex, startIndex + parsedLimit);

    return {
      page: parsedPage,
      limit: parsedLimit,
      total,
      total_pages: totalPages,
      has_next: parsedPage < totalPages,
      has_prev: parsedPage > 1,
      requests: items
    };
  }
}

export const metricsService = new MetricsService();
export { MetricsService };
