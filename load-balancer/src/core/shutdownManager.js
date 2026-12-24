import { config } from "../config/servers.js";

/**
 * Manages graceful shutdown lifecycle:
 * - Stops accepting new incoming connections.
 * - Pauses health check intervals.
 * - Allows in-flight requests to complete within a bounded deadline.
 * - Force-terminates linger connections if deadline expires.
 */
class ShutdownManager {
  constructor() {
    this.isShuttingDown = false;
    this.inFlightRequests = 0;
    this.activeSockets = new Set();
    this.shutdownPromise = null;
    this.onZeroInFlight = null;
  }

  /**
   * Tracks an active in-flight request.
   */
  incrementInFlight() {
    this.inFlightRequests++;
  }

  /**
   * Decrements active in-flight request.
   */
  decrementInFlight() {
    this.inFlightRequests = Math.max(0, this.inFlightRequests - 1);
    if (this.isShuttingDown && this.inFlightRequests === 0 && this.onZeroInFlight) {
      this.onZeroInFlight();
    }
  }

  /**
   * Tracks incoming HTTP client socket for graceful termination.
   * @param {import('node:net').Socket} socket
   */
  trackSocket(socket) {
    this.activeSockets.add(socket);
    socket.once("close", () => {
      this.activeSockets.delete(socket);
    });
  }

  /**
   * Forcefully closes all active client sockets.
   */
  forceCloseSockets() {
    for (const socket of this.activeSockets) {
      try {
        socket.destroy();
      } catch {}
    }
    this.activeSockets.clear();
  }

  /**
   * Initiates graceful shutdown process.
   * @param {Object} options
   * @param {import('node:http').Server | import('node:http').Server[]} [options.server]
   * @param {Object} [options.healthChecker]
   * @param {number} [options.deadlineMs]
   * @param {boolean} [options.exitProcess=false]
   * @returns {Promise<{ clean: boolean, lingering: number }>}
   */
  initiateShutdown({
    server = null,
    healthChecker = null,
    deadlineMs = config.shutdown?.deadlineMs || 10000,
    exitProcess = false
  } = {}) {
    if (this.shutdownPromise) {
      return this.shutdownPromise;
    }

    this.isShuttingDown = true;
    console.log(
      `[ShutdownManager] Initiating graceful shutdown (deadline: ${deadlineMs}ms, in-flight: ${this.inFlightRequests})...`
    );

    // 1. Stop background health checks
    if (healthChecker && typeof healthChecker.stop === "function") {
      healthChecker.stop();
    }

    // 2. Stop accepting new connections on the HTTP server
    // A single server or several (proxy and admin listeners)
    for (const srv of [].concat(server ?? [])) {
      if (typeof srv?.close !== "function") continue;
      srv.close(() => {
        console.log("[ShutdownManager] HTTP server closed to new connections.");
      });
    }

    this.shutdownPromise = new Promise((resolve) => {
      let timer = null;

      const completeShutdown = (clean) => {
        if (timer) clearTimeout(timer);
        this.onZeroInFlight = null;

        if (clean) {
          console.log("[ShutdownManager] All in-flight requests drained cleanly.");
        } else {
          console.warn(
            `[ShutdownManager] Shutdown deadline reached with ${this.inFlightRequests} request(s) still in-flight. Force-closing sockets.`
          );
          this.forceCloseSockets();
        }

        const result = { clean, lingering: this.inFlightRequests };
        resolve(result);

        if (exitProcess) {
          process.exit(clean ? 0 : 1);
        }
      };

      // If no in-flight requests remain, finish immediately
      if (this.inFlightRequests === 0) {
        completeShutdown(true);
        return;
      }

      // Wait for in-flight requests to complete
      this.onZeroInFlight = () => {
        completeShutdown(true);
      };

      // Hard deadline timer
      timer = setTimeout(() => {
        completeShutdown(false);
      }, deadlineMs);
    });

    return this.shutdownPromise;
  }

  /**
   * Resets shutdown state (for testing).
   */
  reset() {
    this.isShuttingDown = false;
    this.inFlightRequests = 0;
    this.activeSockets.clear();
    this.shutdownPromise = null;
    this.onZeroInFlight = null;
  }
}

export const shutdownManager = new ShutdownManager();
