import { eventBus } from "../services/eventBus.js";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Publishes every successful administrative change on the management API as an
 * "admin.action" cluster event (who: client IP, what: method + path).
 */
export function auditTrail(req, res, next) {
  if (!MUTATING.has(req.method)) return next();
  res.once("finish", () => {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      const action = `${req.method} ${req.baseUrl}${req.path}`;
      eventBus.emit("admin.action", action, {
        method: req.method,
        path: `${req.baseUrl}${req.path}`,
        status: res.statusCode,
        client: req.headers["x-client"] || req.socket.remoteAddress
      });
    }
  });
  next();
}
