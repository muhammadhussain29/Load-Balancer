import crypto from "node:crypto";
import { config } from "../config/servers.js";
import { errorResponse } from "../utils/response.js";

/**
 * Authentication Middleware for Administrative Dashboard Operations.
 * Enforces API Key verification on mutating administrative endpoints.
 * 
 * Credentials can be supplied via:
 * 1. 'x-api-key' header
 * 2. 'Authorization: Bearer <token>' or 'Authorization: ApiKey <token>'
 * 3. 'admin_api_key' cookie
 */
export function requireAdminAuth(req, res, next) {
  const configuredKey = config.adminApiKey;

  if (!configuredKey) {
    return errorResponse(res, "Authentication error: admin key is not configured", 500);
  }

  let providedKey = req.headers["x-api-key"];

  // Inspect Authorization header
  if (!providedKey && req.headers["authorization"]) {
    const authHeader = req.headers["authorization"].trim();
    if (/^Bearer\s+/i.test(authHeader)) {
      providedKey = authHeader.replace(/^Bearer\s+/i, "").trim();
    } else if (/^ApiKey\s+/i.test(authHeader)) {
      providedKey = authHeader.replace(/^ApiKey\s+/i, "").trim();
    } else {
      providedKey = authHeader;
    }
  }

  // Inspect cookie
  if (!providedKey && req.headers.cookie) {
    const cookies = req.headers.cookie.split(";").map((c) => c.trim());
    for (const c of cookies) {
      if (c.startsWith("admin_api_key=")) {
        providedKey = decodeURIComponent(c.slice("admin_api_key=".length)).trim();
        break;
      }
    }
  }

  // Reject missing credentials
  if (!providedKey || typeof providedKey !== "string" || !providedKey.trim()) {
    return errorResponse(res, "Unauthorized: missing admin API key", 401);
  }

  // Timing-safe comparison to prevent timing attacks
  const expectedHash = crypto.createHash("sha256").update(configuredKey).digest();
  const providedHash = crypto.createHash("sha256").update(providedKey.trim()).digest();

  if (!crypto.timingSafeEqual(expectedHash, providedHash)) {
    return errorResponse(res, "Unauthorized: invalid admin API key", 401);
  }

  next();
}
