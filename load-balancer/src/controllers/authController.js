import { config } from "../config/servers.js";
import { authenticate } from "../middleware/auth.js";
import { controlPlane } from "../services/controlPlane.js";
import { UserError, userStore } from "../services/userStore.js";
import { errorResponse, successResponse } from "../utils/response.js";
import { signSession } from "../utils/sessionToken.js";

function sendUserError(res, err) {
  if (err instanceof UserError) return errorResponse(res, err.message, err.status, { code: err.code });
  console.error("[Auth] user operation failed:", err.message);
  return errorResponse(res, "User store unavailable", 503, { code: "USER_STORE_UNAVAILABLE" });
}

const issue = (user) => ({
  token: signSession(
    { username: user.username, role: user.role, version: user.token_version },
    config.auth.sessionSecret,
    config.auth.sessionTtlSeconds
  ),
  expires_in: config.auth.sessionTtlSeconds,
  user: { username: user.username, role: user.role }
});

function audit(req, status, actor, extra = {}) {
  const entry = controlPlane.auditEntry(req, status, [], { actor, route: req.baseUrl + req.route.path, ...extra });
  controlPlane.recordAudit(entry);
}

export const authController = {
  /** POST /auth/login {username, password} → a session token (the BFF stores it in an HttpOnly cookie). */
  async login(req, res) {
    const { username, password } = req.body || {};
    if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
      return errorResponse(res, "username and password are required", 400);
    }
    // The BFF forwards the browser's address; otherwise the direct peer
    const clientIp = (typeof req.headers["x-client-ip"] === "string" && req.headers["x-client-ip"].slice(0, 64)) || req.ip;
    const result = await userStore.verifyLogin(username, password, clientIp);
    const name = username.trim().toLowerCase().slice(0, 40);
    if (!result.ok) {
      if (result.reason === "locked") {
        res.setHeader("Retry-After", String(result.retryAfterSeconds));
        audit(req, 429, name, { target: name });
        return errorResponse(res, "Too many failed sign-in attempts. Try again later.", 429, {
          code: "LOGIN_LOCKED",
          retry_after_seconds: result.retryAfterSeconds
        });
      }
      audit(req, 401, name, { target: name });
      return errorResponse(res, "Invalid username or password", 401, { code: "INVALID_CREDENTIALS" });
    }
    audit(req, 200, result.user.username, { target: result.user.username });
    return successResponse(res, issue(result.user), "Signed in");
  },

  /** GET /auth/me → the caller's identity. */
  me(req, res) {
    return successResponse(res, {
      username: req.auth.username ?? null,
      role: req.auth.role,
      kind: req.auth.kind,
      actor: req.auth.actor
    });
  },

  /** POST /auth/password {current_password, new_password} — any signed-in user, for their own account. */
  async changeOwnPassword(req, res) {
    const auth = authenticate(req);
    if (!auth || auth.kind !== "session") {
      return errorResponse(res, "Sign in with a dashboard account to change its password", 401);
    }
    req.auth = auth;
    const { current_password: current, new_password: next } = req.body || {};
    const check = await userStore.verifyLogin(auth.username, current, `password-change|${req.ip}`);
    if (!check.ok) {
      audit(req, 403, auth.username, { target: auth.username });
      return errorResponse(res, check.reason === "locked" ? "Too many attempts; try later" : "Current password is incorrect", check.reason === "locked" ? 429 : 403);
    }
    try {
      const user = await userStore.update(auth.username, { password: next });
      audit(req, 200, auth.username, { target: auth.username });
      // Old tokens are revoked by the version bump: hand back a fresh one
      return successResponse(res, issue(userStore.users.get(user.username)), "Password changed");
    } catch (err) {
      audit(req, err.status || 503, auth.username, { target: auth.username });
      return sendUserError(res, err);
    }
  },

  listUsers(req, res) {
    return successResponse(res, { users: userStore.list(), persistent: userStore.persistent });
  },

  async createUser(req, res) {
    try {
      const { username, password, role } = req.body || {};
      return successResponse(res, await userStore.create({ username, password, role }), "User created", 201);
    } catch (err) {
      return sendUserError(res, err);
    }
  },

  async updateUser(req, res) {
    try {
      const { role, password } = req.body || {};
      return successResponse(res, await userStore.update(req.params.username, { role, password }), "User updated");
    } catch (err) {
      return sendUserError(res, err);
    }
  },

  async deleteUser(req, res) {
    if (req.auth.username === req.params.username) {
      return errorResponse(res, "You cannot delete your own account", 409, { code: "SELF_DELETE" });
    }
    try {
      await userStore.remove(req.params.username);
      return successResponse(res, { username: req.params.username }, "User deleted");
    } catch (err) {
      return sendUserError(res, err);
    }
  }
};
