import http from "node:http";
import { performance } from "node:perf_hooks";
import { config } from "../config/servers.js";
import { serverPool } from "../core/serverPool.js";

/**
 * HealthChecker periodically monitors backend servers by pinging their /health endpoint.
 * Source of truth is updated in the serverPool.
 */
class HealthChecker {
  constructor(pool = serverPool, options = config.healthCheck) {
    this.pool = pool;
    this.intervalMs = options.intervalMs;
    this.timeoutMs = options.timeoutMs;
    this.path = options.path;
    this.rise = options.rise ?? 2;
    this.fall = options.fall ?? 3;
    this.timer = null;
    this.isRunning = false;
  }

  /**
   * Probes a single backend server via native Node.js HTTP request.
   * @param {Object} server
   * @returns {Promise<boolean>}
   */
  async checkServer(server, { decisive = false } = {}) {
    return new Promise((resolve) => {
      let settled = false;
      const started = performance.now();
      // reason: why a probe failed (timeout, connection error, status, body)
      const done = (ok, reason = null) => {
        if (settled) return;
        settled = true;
        const latencyMs = Number((performance.now() - started).toFixed(2));
        this.pool.recordHealthProbe(server.server_id, ok, {
          rise: this.rise,
          fall: this.fall,
          decisive,
          reason,
          latencyMs
        });
        resolve(ok);
      };
      const options = {
        hostname: server.host,
        port: server.port,
        path: this.path,
        method: "GET",
        timeout: this.timeoutMs
      };

      const req = http.request(options, (res) => {
        let body = "";
        res.setEncoding("utf8");

        res.on("data", (chunk) => {
          body += chunk;
        });

        res.on("end", () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const json = JSON.parse(body);
              done(json.status === "healthy", json.status === "healthy" ? null : `reported status '${String(json.status).slice(0, 40)}'`);
            } catch {
              done(false, "invalid health response body");
            }
          } else {
            done(false, `HTTP ${res.statusCode}`);
          }
        });
      });

      req.on("timeout", () => {
        done(false, `timeout after ${this.timeoutMs}ms`);
        req.destroy();
      });

      req.on("error", (err) => {
        done(false, err.code || err.message);
      });

      req.end();
    });
  }

  /**
   * Performs an immediate health check across all configured servers.
   */
  async checkAll() {
    const servers = this.pool.getAllServers();
    await Promise.all(servers.map((s) => this.checkServer(s)));
  }

  /**
   * Starts periodic health checking.
   */
  start() {
    if (this.isRunning) return;
    this.isRunning = true;

    console.log(
      `[HealthChecker] Started monitoring (${this.pool.getAllServers().length} backends every ${this.intervalMs}ms, timeout ${this.timeoutMs}ms, fall ${this.fall}, rise ${this.rise})`
    );

    // Initial check right away
    this.checkAll();

    // Periodic timer
    this.timer = setInterval(() => {
      this.checkAll();
    }, this.intervalMs);
  }

  /**
   * Stops periodic health checking (for graceful shutdown).
   */
  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.isRunning = false;
    console.log("[HealthChecker] Monitoring stopped.");
  }
}

export const healthChecker = new HealthChecker();
export { HealthChecker };
