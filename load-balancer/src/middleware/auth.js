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
/** Extracts the admin key from the x-api-key header, Authorization header or cookie. */
function providedAdminKey(req) {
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
  return typeof providedKey === "string" && providedKey.trim() ? providedKey.trim() : null;
}

/**
 * Checks the admin key without responding.
 * @returns {"ok"|"missing"|"invalid"|"unconfigured"}
 */
export function checkAdminKey(req) {
  const configuredKey = config.adminApiKey;
  if (!configuredKey) return "unconfigured";
  const providedKey = providedAdminKey(req);
  if (!providedKey) return "missing";
  // Timing-safe comparison to prevent timing attacks
  const expectedHash = crypto.createHash("sha256").update(configuredKey).digest();
  const providedHash = crypto.createHash("sha256").update(providedKey).digest();
  return crypto.timingSafeEqual(expectedHash, providedHash) ? "ok" : "invalid";
}

export function requireAdminAuth(req, res, next) {
  const result = checkAdminKey(req);
  if (result === "unconfigured") {
    return errorResponse(res, "Authentication error: admin key is not configured", 500);
  }
  if (result === "missing") {
    return errorResponse(res, "Unauthorized: missing admin API key", 401);
  }
  if (result === "invalid") {
    return errorResponse(res, "Unauthorized: invalid admin API key", 401);
  }
  next();
}
