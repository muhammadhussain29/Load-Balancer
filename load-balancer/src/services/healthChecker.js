import http from "node:http";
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
    this.timer = null;
    this.isRunning = false;
  }

  /**
   * Probes a single backend server via native Node.js HTTP request.
   * @param {Object} server
   * @returns {Promise<boolean>}
   */
  async checkServer(server) {
    return new Promise((resolve) => {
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
              const isHealthy = json.status === "healthy";
              this.pool.setServerHealth(server.server_id, isHealthy);
              resolve(isHealthy);
            } catch {
              this.pool.setServerHealth(server.server_id, false);
              resolve(false);
            }
          } else {
            this.pool.setServerHealth(server.server_id, false);
            resolve(false);
          }
        });
      });

      req.on("timeout", () => {
        req.destroy();
        this.pool.setServerHealth(server.server_id, false);
        resolve(false);
      });

      req.on("error", () => {
        this.pool.setServerHealth(server.server_id, false);
        resolve(false);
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
      `[HealthChecker] Started monitoring (${this.pool.getAllServers().length} backends every ${this.intervalMs}ms, timeout ${this.timeoutMs}ms)`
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
