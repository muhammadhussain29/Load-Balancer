/**
 * Request logging middleware for incoming load balancer traffic.
 * Skips internal dashboard polling traffic to prevent log noise.
 */
export function requestLogger(req, res, next) {
  // If it's a dashboard route, do not clutter console proxy logs
  if (req.path.startsWith("/api/dashboard")) {
    return next();
  }

  const start = Date.now();
  const requestId = req.headers["x-request-id"] || "-";

  res.on("finish", () => {
    const duration = Date.now() - start;
    console.log(
      `[HTTP] [${requestId}] ${req.method} ${req.originalUrl || req.url} -> ${res.statusCode} (${duration}ms)`
    );
  });

  next();
}
