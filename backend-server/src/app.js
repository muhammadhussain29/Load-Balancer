import express from "express";

/**
 * Creates the reusable backend Express application.
 * @param {Object} options
 * @param {string} options.serverId - Unique server identifier (e.g., 'server-1')
 * @param {number} options.port - Listening port
 * @param {number} options.responseDelay - Default artificial response delay in ms
 * @returns {express.Express}
 */
export function createApp({ serverId = "server-default", port = 8001, responseDelay = 0 } = {}) {
  const app = express();

  // Internal in-memory simulation state
  const simulation = {
    delay: responseDelay || 0,
    failed: false,
    failureStatus: 500,
    failureMessage: `Simulated backend server failure on ${serverId}`
  };

  // Parse JSON and URL-encoded bodies for standard API testing
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Internal simulation management endpoint
  app.get("/_simulation", (req, res) => {
    res.status(200).json({
      success: true,
      server_id: serverId,
      port: Number(port),
      simulation: {
        delay: simulation.delay,
        failed: simulation.failed,
        failure_status: simulation.failureStatus,
        state: simulation.failed ? "failed" : simulation.delay > 0 ? "slow" : "normal"
      }
    });
  });

  app.post("/_simulation", (req, res) => {
    const { delay, failed, failure_status, failureStatus } = req.body || {};

    if (delay !== undefined) {
      const parsedDelay = parseInt(delay, 10);
      if (!isNaN(parsedDelay) && parsedDelay >= 0 && parsedDelay <= 30000) {
        simulation.delay = parsedDelay;
      }
    }

    if (failed !== undefined) {
      simulation.failed = Boolean(failed);
    }

    const targetStatus = failure_status !== undefined ? failure_status : failureStatus;
    if (targetStatus !== undefined) {
      const parsedStatus = parseInt(targetStatus, 10);
      if (parsedStatus >= 400 && parsedStatus <= 599) {
        simulation.failureStatus = parsedStatus;
      }
    }

    res.status(200).json({
      success: true,
      server_id: serverId,
      port: Number(port),
      simulation: {
        delay: simulation.delay,
        failed: simulation.failed,
        failure_status: simulation.failureStatus,
        state: simulation.failed ? "failed" : simulation.delay > 0 ? "slow" : "normal"
      }
    });
  });

  // Failure simulation middleware: If server is marked failed, intercept all app & health requests
  app.use((req, res, next) => {
    // Never block internal simulation endpoint so it can be restored
    if (req.path === "/_simulation") {
      return next();
    }

    if (simulation.failed) {
      return res.status(simulation.failureStatus).json({
        status: "unhealthy",
        success: false,
        server_id: serverId,
        port: Number(port),
        error: simulation.failureMessage,
        code: "SIMULATED_FAILURE",
        timestamp: new Date().toISOString()
      });
    }

    next();
  });

  // Artificial delay middleware for application traffic
  app.use((req, res, next) => {
    // Health check endpoint and simulation endpoints bypass artificial delay
    // to keep health monitoring responsive while application proxy traffic is delayed
    if (req.path === "/health" || req.path === "/_simulation") {
      return next();
    }

    const delayParam = req.query.delay || req.headers["x-delay"];
    const delayMs = delayParam !== undefined ? parseInt(delayParam, 10) : simulation.delay;

    if (delayMs > 0 && !isNaN(delayMs)) {
      setTimeout(next, delayMs);
    } else {
      next();
    }
  });

  // Echo incoming request ID back in the response headers if present
  app.use((req, res, next) => {
    const requestId = req.headers["x-request-id"];
    if (requestId) {
      res.setHeader("x-request-id", requestId);
    }
    res.setHeader("x-served-by", serverId);
    next();
  });

  // Health check endpoint
  app.get("/health", (req, res) => {
    res.status(200).json({
      status: "healthy",
      server_id: serverId,
      port: Number(port)
    });
  });

  // Primary test endpoint supporting GET, POST, PUT, DELETE, PATCH
  const testHandler = (req, res) => {
    const statusCode = parseInt(req.query.status, 10) || 200;
    res.status(statusCode).json({
      success: statusCode >= 200 && statusCode < 400,
      server_id: serverId,
      port: Number(port),
      method: req.method,
      path: req.originalUrl || req.url,
      query: req.query,
      body: req.body,
      headers: {
        "x-request-id": req.headers["x-request-id"] || null,
        "x-forwarded-for": req.headers["x-forwarded-for"] || null,
        "x-forwarded-host": req.headers["x-forwarded-host"] || null,
        "x-forwarded-proto": req.headers["x-forwarded-proto"] || null
      },
      message: "Request processed successfully",
      timestamp: new Date().toISOString()
    });
  };

  app.all("/api/test", testHandler);

  // Catch-all route to handle any other application endpoints
  app.use((req, res) => {
    res.status(200).json({
      success: true,
      server_id: serverId,
      port: Number(port),
      method: req.method,
      path: req.originalUrl || req.url,
      message: `Processed by ${serverId} on port ${port}`,
      timestamp: new Date().toISOString()
    });
  });

  return app;
}
