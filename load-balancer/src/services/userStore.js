import { config } from "../config/servers.js";
import { DUMMY_HASH, hashPassword, passwordProblem, verifyPassword } from "../utils/passwords.js";
import { controlPlane as defaultControlPlane } from "./controlPlane.js";
import { eventBus } from "./eventBus.js";

const USERNAME_RE = /^[a-z0-9_.-]{3,40}$/;
const ROLES = new Set(["admin", "viewer"]);
const REFRESH_MS = 30000;

export class UserError extends Error {
  constructor(message, status = 400, code = "INVALID_USER") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const publicUser = (u) => ({
  username: u.username,
  role: u.role,
  created_at: u.created_at,
  updated_at: u.updated_at,
  last_login_at: u.last_login_at
});

/**
 * Dashboard accounts (roles: admin, viewer).
 *
 * Stored in the control-plane database (`users`, scrypt hashes) when it is available,
 * otherwise in memory. The first administrator is created once from
 * DASHBOARD_ADMIN_PASSWORD when no user exists. All users are cached in memory (there
 * are few), so authenticating a request never touches the database; replicas refresh
 * the cache on a `users.changed` event and every 30 s.
 *
 * Each user has a token version: changing the password or role, or deleting the user,
 * increments it and thereby revokes every session token issued before.
 */
export class UserStore {
  constructor({ controlPlane = defaultControlPlane, options = config.auth } = {}) {
    this.cp = controlPlane;
    this.options = options;
    this.users = new Map();
    this.failures = new Map();
    this.timer = null;
  }

  get persistent() {
    return this.cp.enabled;
  }

  t() {
    return `${this.cp.schema}.users`;
  }

  async init() {
    if (this.persistent) {
      await this.reload();
      if (this.users.size === 0) await this.bootstrap();
      eventBus.onRemote("users.changed", () => void this.reload().catch(() => {}));
      this.timer = setInterval(() => void this.reload().catch(() => {}), REFRESH_MS);
      this.timer.unref?.();
    } else {
      await this.bootstrap();
    }
    if (this.users.size === 0) {
      console.warn(
        "[Auth] No dashboard users exist. Set DASHBOARD_ADMIN_PASSWORD to create the first administrator; until then only the admin API key works."
      );
    }
    return this.users.size;
  }

  async bootstrap() {
    const password = this.options.bootstrapPassword;
    if (!password) return;
    const problem = passwordProblem(password);
    if (problem) {
      console.error(`[Auth] DASHBOARD_ADMIN_PASSWORD rejected: ${problem}. No administrator was created.`);
      return;
    }
    const username = this.options.bootstrapUsername.toLowerCase();
    if (!USERNAME_RE.test(username)) {
      console.error("[Auth] DASHBOARD_ADMIN_USERNAME must be 3-40 characters of a-z, 0-9, '.', '_' or '-'.");
      return;
    }
    const hash = await hashPassword(password);
    if (this.persistent) {
      // Replicas may boot together: only the first insert wins
      await this.cp.db.query(
        `INSERT INTO ${this.t()} (username, password_hash, role) VALUES ($1, $2, 'admin') ON CONFLICT DO NOTHING`,
        [username, hash]
      );
      await this.reload();
    } else {
      const now = new Date().toISOString();
      this.users.set(username, {
        username,
        password_hash: hash,
        role: "admin",
        token_version: 0,
        created_at: now,
        updated_at: now,
        last_login_at: null
      });
    }
    console.log(`[Auth] Created the initial administrator '${username}'.`);
  }

  async reload() {
    if (!this.persistent) return;
    const { rows } = await this.cp.db.query(`SELECT * FROM ${this.t()}`);
    this.users = new Map(
      rows.map((r) => [
        r.username,
        {
          ...r,
          created_at: r.created_at?.toISOString?.() ?? r.created_at,
          updated_at: r.updated_at?.toISOString?.() ?? r.updated_at,
          last_login_at: r.last_login_at?.toISOString?.() ?? r.last_login_at
        }
      ])
    );
  }

  /** The current user for verified session claims, or null if revoked/removed. */
  resolveSession(claims) {
    const user = this.users.get(claims.sub);
    if (!user || user.token_version !== claims.ver) return null;
    return user;
  }

  list() {
    return [...this.users.values()].map(publicUser).sort((a, b) => a.username.localeCompare(b.username));
  }

  // ---------------------------------------------------------------- login

  /**
   * Verifies credentials with a lockout after repeated failures per (username, client IP).
   * @returns {Promise<{ok: true, user: Object} | {ok: false, reason: "invalid"|"locked", retryAfterSeconds?: number}>}
   */
  async verifyLogin(username, password, clientIp) {
    const name = typeof username === "string" ? username.trim().toLowerCase() : "";
    const key = `${name}|${clientIp}`;
    const now = Date.now();
    const entry = this.failures.get(key);
    if (entry && entry.lockedUntil > now) {
      return { ok: false, reason: "locked", retryAfterSeconds: Math.ceil((entry.lockedUntil - now) / 1000) };
    }

    const user = this.users.get(name);
    // Always run scrypt so unknown usernames take as long as wrong passwords
    const valid = await verifyPassword(String(password ?? ""), user?.password_hash ?? DUMMY_HASH);
    if (!user || !valid) {
      const failures = (entry && entry.lockedUntil <= now && entry.lockedUntil !== 0 ? 0 : entry?.count ?? 0) + 1;
      const locked = failures >= this.options.loginMaxFailures;
      this.failures.set(key, {
        count: locked ? 0 : failures,
        lockedUntil: locked ? now + this.options.loginLockoutSeconds * 1000 : 0
      });
      if (this.failures.size > 10000) this.failures.delete(this.failures.keys().next().value);
      return locked
        ? { ok: false, reason: "locked", retryAfterSeconds: this.options.loginLockoutSeconds }
        : { ok: false, reason: "invalid" };
    }

    this.failures.delete(key);
    user.last_login_at = new Date().toISOString();
    if (this.persistent) {
      this.cp.db
        .query(`UPDATE ${this.t()} SET last_login_at = now() WHERE username = $1`, [user.username])
        .catch(() => {});
    }
    return { ok: true, user };
  }

  // ---------------------------------------------------------------- management

  async create({ username, password, role }) {
    const name = typeof username === "string" ? username.trim().toLowerCase() : "";
    if (!USERNAME_RE.test(name)) {
      throw new UserError("Username must be 3-40 characters of a-z, 0-9, '.', '_' or '-'");
    }
    if (!ROLES.has(role)) throw new UserError("Role must be 'admin' or 'viewer'");
    const problem = passwordProblem(password);
    if (problem) throw new UserError(problem);
    if (this.users.has(name)) throw new UserError(`User '${name}' already exists`, 409, "USER_EXISTS");

    const hash = await hashPassword(password);
    if (this.persistent) {
      try {
        await this.cp.db.query(`INSERT INTO ${this.t()} (username, password_hash, role) VALUES ($1, $2, $3)`, [
          name,
          hash,
          role
        ]);
      } catch (err) {
        if (err.code === "23505") throw new UserError(`User '${name}' already exists`, 409, "USER_EXISTS");
        throw err;
      }
      await this.changed();
    } else {
      const now = new Date().toISOString();
      this.users.set(name, { username: name, password_hash: hash, role, token_version: 0, created_at: now, updated_at: now, last_login_at: null });
    }
    return publicUser(this.users.get(name));
  }

  async update(username, { role, password }) {
    const user = this.users.get(username);
    if (!user) throw new UserError(`User '${username}' not found`, 404, "USER_NOT_FOUND");
    if (role !== undefined && !ROLES.has(role)) throw new UserError("Role must be 'admin' or 'viewer'");
    if (role === "viewer" && user.role === "admin" && this.adminCount() === 1) {
      throw new UserError("Cannot demote the last administrator", 409, "LAST_ADMIN");
    }
    let hash;
    if (password !== undefined) {
      const problem = passwordProblem(password);
      if (problem) throw new UserError(problem);
      hash = await hashPassword(password);
    }
    if (role === undefined && hash === undefined) throw new UserError("Nothing to update");

    if (this.persistent) {
      await this.cp.db.query(
        `UPDATE ${this.t()} SET role = COALESCE($2, role), password_hash = COALESCE($3, password_hash),
           token_version = token_version + 1, updated_at = now() WHERE username = $1`,
        [username, role ?? null, hash ?? null]
      );
      await this.changed();
    } else {
      if (role !== undefined) user.role = role;
      if (hash !== undefined) user.password_hash = hash;
      user.token_version += 1;
      user.updated_at = new Date().toISOString();
    }
    return publicUser(this.users.get(username));
  }

  async remove(username) {
    const user = this.users.get(username);
    if (!user) throw new UserError(`User '${username}' not found`, 404, "USER_NOT_FOUND");
    if (user.role === "admin" && this.adminCount() === 1) {
      throw new UserError("Cannot delete the last administrator", 409, "LAST_ADMIN");
    }
    if (this.persistent) {
      await this.cp.db.query(`DELETE FROM ${this.t()} WHERE username = $1`, [username]);
      await this.changed();
    } else {
      this.users.delete(username);
    }
  }

  adminCount() {
    return [...this.users.values()].filter((u) => u.role === "admin").length;
  }

  /** Reloads the cache and tells other replicas to do the same. */
  async changed() {
    await this.reload();
    eventBus.emit("users.changed", "Dashboard users changed", {});
  }

  close() {
    clearInterval(this.timer);
  }
}

export const userStore = new UserStore();
