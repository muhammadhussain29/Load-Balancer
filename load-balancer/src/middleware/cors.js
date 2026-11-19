import { config } from "../config/servers.js";

/**
 * Cross-Origin Resource Sharing (CORS) Middleware.
 * Enables web browsers (e.g., Next.js frontend on http://localhost:3000)
 * to communicate seamlessly with the Load Balancer dashboard APIs.
 */
export function corsMiddleware(req, res, next) {
  const origin = req.headers.origin;
  const allowedOrigins = config.corsAllowedOrigins || [
    "http://localhost:3000",
    "http://127.0.0.1:3000"
  ];

  // Validate and reflect allowed origin, avoiding wildcard with credentials
  if (origin) {
    if (
      allowedOrigins.includes(origin) ||
      origin.startsWith("http://localhost:") ||
      origin.startsWith("http://127.0.0.1:")
    ) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
    }
  } else {
    // Default allowed origin for same-origin or non-browser tooling
    res.setHeader("Access-Control-Allow-Origin", allowedOrigins[0] || "http://localhost:3000");
    res.setHeader("Access-Control-Allow-Credentials", "true");
  }

  // Allowed HTTP methods
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, PATCH, DELETE, OPTIONS"
  );

  // Allowed request headers (including x-client, x-api-key, Authorization)
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, x-client, x-api-key, Accept, X-Requested-With, x-request-id, x-delay"
  );

  // Cache preflight response for 24 hours (in seconds)
  res.setHeader("Access-Control-Max-Age", "86400");

  // Handle browser preflight OPTIONS request
  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  next();
}
