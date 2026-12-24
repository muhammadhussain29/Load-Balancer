import express from "express";
import dashboardRoutes from "./routes/dashboardRoutes.js";
import proxyRoutes from "./routes/proxyRoutes.js";
import { corsMiddleware } from "./middleware/cors.js";
import { securityHeadersMiddleware } from "./middleware/securityHeaders.js";
import { requestLogger } from "./middleware/requestLogger.js";
import { errorResponse } from "./utils/response.js";
import { setDeniedHandler, setSessionResolver } from "./middleware/auth.js";
import { controlPlane } from "./services/controlPlane.js";
import { userStore } from "./services/userStore.js";

// Sessions resolve against the user store; rejected management calls are audited (sampled)
setSessionResolver((claims) => userStore.resolveSession(claims));
setDeniedHandler((req, status) => controlPlane.recordDenied(req, status));

/**
 * Creates the Load Balancer Express application.
 *
 * @param {Object} [options]
 * @param {"combined"|"proxy"|"admin"} [options.role="combined"]
 *   - "proxy": public data plane only; the management API is not reachable on it.
 *   - "admin": management API only (`/api/dashboard/*`, `/health`), for ADMIN_PORT.
 *   - "combined": both on one listener (local development and tests).
 */
export function createApp({ role = "combined" } = {}) {
  const app = express();

  // Security: Do not expose technology stack
  app.disable("x-powered-by");

  // Global HTTP Security Headers
  app.use(securityHeadersMiddleware);

  // CORS Middleware for browser frontend access
  app.use(corsMiddleware);

  // Request logger for incoming proxy traffic
  app.use(requestLogger);

  if (role !== "proxy") {
    // Management API (JSON bodies with bounded payload limits)
    app.use(
      "/api/dashboard",
      express.json({ limit: "1mb" }),
      express.urlencoded({ extended: true, limit: "1mb" }),
      dashboardRoutes
    );
  }

  if (role === "admin") {
    app.get("/health", (req, res) => res.redirect(307, "/api/dashboard/health"));
    app.use((req, res) => errorResponse(res, "Not found on the management listener", 404));
  } else {
    if (role === "proxy") {
      // The management plane lives on its own port; never forward these paths to backends
      app.use("/api/dashboard", (req, res) =>
        errorResponse(res, "The management API is not served on the public port", 404)
      );
    }
    // Everything else is proxied. No global body parsers: the raw stream goes to the backend
    app.use("/", proxyRoutes);
  }

  // Centralized Error Handling Middleware
  app.use((err, req, res, next) => {
    console.error(`[Error] Unhandled error on ${req.method} ${req.url}:`, err.message);

    if (res.headersSent) {
      return next(err);
    }

    const statusCode = err.statusCode || err.status || 500;
    // Do not leak stack traces or raw internals in production error responses
    const message = err.message || "Internal Server Error";

    return errorResponse(res, message, statusCode);
  });

  return app;
}
