import express from "express";
import dashboardRoutes from "./routes/dashboardRoutes.js";
import proxyRoutes from "./routes/proxyRoutes.js";
import { corsMiddleware } from "./middleware/cors.js";
import { securityHeadersMiddleware } from "./middleware/securityHeaders.js";
import { requestLogger } from "./middleware/requestLogger.js";
import { errorResponse } from "./utils/response.js";

/**
 * Creates and configures the Load Balancer Express application.
 */
export function createApp() {
  const app = express();

  // Security: Do not expose technology stack
  app.disable("x-powered-by");

  // Global HTTP Security Headers
  app.use(securityHeadersMiddleware);

  // CORS Middleware for browser frontend access
  app.use(corsMiddleware);

  // Request logger for incoming proxy traffic
  app.use(requestLogger);

  // Mount Dashboard Management APIs (with JSON body parsing and bounded payload limits)
  app.use(
    "/api/dashboard",
    express.json({ limit: "1mb" }),
    express.urlencoded({ extended: true, limit: "1mb" }),
    dashboardRoutes
  );

  // Mount Proxy routes for all other traffic
  // Note: We avoid global body parsers here so raw req stream pipes directly to backend
  app.use("/", proxyRoutes);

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
