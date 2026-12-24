import crypto from "node:crypto";
import { config } from "../config/servers.js";
import { errorResponse } from "../utils/response.js";
import { verifySession } from "../utils/sessionToken.js";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Extracts the admin API key from the x-api-key header, `Authorization: ApiKey …` or cookie. */
function providedApiKey(req) {
  if (typeof req.headers["x-api-key"] === "string" && req.headers["x-api-key"].trim()) {
    return req.headers["x-api-key"].trim();
  }
  const authHeader = typeof req.headers.authorization === "string" ? req.headers.authorization.trim() : "";
  if (/^ApiKey\s+/i.test(authHeader)) return authHeader.replace(/^ApiKey\s+/i, "").trim();
  // A bearer value that is not a session token (no ".") is treated as the API key
  if (/^Bearer\s+/i.test(authHeader)) {
    const value = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (value && !value.includes(".")) return value;
  }
  if (req.headers.cookie) {
    for (const c of req.headers.cookie.split(";").map((x) => x.trim())) {
      if (c.startsWith("admin_api_key=")) return decodeURIComponent(c.slice("admin_api_key=".length)).trim();
    }
  }
  return null;
}

function bearerSession(req) {
  const authHeader = typeof req.headers.authorization === "string" ? req.headers.authorization.trim() : "";
  if (!/^Bearer\s+/i.test(authHeader)) return null;
  const value = authHeader.replace(/^Bearer\s+/i, "").trim();
  return value.includes(".") ? value : null;
}

/**
 * Checks the admin API key without responding.
 * @returns {"ok"|"missing"|"invalid"|"unconfigured"}
 */
export function checkAdminKey(req) {
  const configuredKey = config.adminApiKey;
  if (!configuredKey) return "unconfigured";
  const providedKey = providedApiKey(req);
  if (!providedKey) return "missing";
  // Timing-safe comparison of fixed-length digests
  const expectedHash = crypto.createHash("sha256").update(configuredKey).digest();
  const providedHash = crypto.createHash("sha256").update(providedKey).digest();
  return crypto.timingSafeEqual(expectedHash, providedHash) ? "ok" : "invalid";
}

/** Set by the server at boot: resolves session claims to a current user (or null). */
let sessionResolver = () => null;
export function setSessionResolver(fn) {
  sessionResolver = fn;
}

/** Called for every rejected management request (audit sampling). */
let onDenied = () => {};
export function setDeniedHandler(fn) {
  onDenied = fn;
}

/**
 * Identifies the caller of a management request.
 * - API key (automation, scripts): full admin rights; may name itself via x-admin-actor.
 * - Session token (dashboard users, `Authorization: Bearer <token>`): role from the user record.
 * @returns {{ kind: "api-key"|"session", role: "admin"|"viewer", actor: string, username?: string } | null}
 */
export function authenticate(req) {
  const token = bearerSession(req);
  if (token) {
    const claims = verifySession(token, config.auth.sessionSecret);
    if (!claims) return null;
    const user = sessionResolver(claims);
    if (!user) return null;
    return { kind: "session", role: user.role, actor: user.username, username: user.username };
  }
  if (checkAdminKey(req) === "ok") {
    const named = typeof req.headers["x-admin-actor"] === "string" ? req.headers["x-admin-actor"].trim() : "";
    const actor = /^[\w.@-]{1,64}$/.test(named) ? `api-key:${named}` : "api-key";
    return { kind: "api-key", role: "admin", actor };
  }
  return null;
}

/**
 * Management API guard: every request needs credentials (reads too, unless
 * MANAGEMENT_READ_AUTH=false), and anything but a read needs the admin role.
 * Rejections are 401 (no/invalid credentials) or 403 (viewer attempting a change).
 */
export function managementAuth(req, res, next) {
  const isRead = READ_METHODS.has(req.method);
  const auth = authenticate(req);
  if (auth) req.auth = auth;

  if (!auth && (!isRead || config.auth.requireAuthForReads)) {
    res.once("finish", () => onDenied(req, res.statusCode));
    return errorResponse(res, "Unauthorized: sign in or provide the admin API key", 401);
  }
  if (!isRead && auth.role !== "admin") {
    res.once("finish", () => onDenied(req, res.statusCode));
    return errorResponse(res, `Forbidden: the '${auth.role}' role cannot change configuration`, 403);
  }
  next();
}

/** Route-level guard kept for explicitness on administrative routes. */
export function requireAdminAuth(req, res, next) {
  if (req.auth?.role === "admin") return next();
  const auth = req.auth ?? authenticate(req);
  if (auth?.role === "admin") {
    req.auth = auth;
    return next();
  }
  return errorResponse(res, auth ? "Forbidden: administrator role required" : "Unauthorized", auth ? 403 : 401);
}
