import pg from "pg";
import { config } from "../config/servers.js";
import { serverPool as defaultServerPool } from "../core/serverPool.js";
import { routeRuleEngine as defaultRuleEngine } from "../routing/routeRuleEngine.js";
import { strategyManager as defaultStrategyManager } from "../strategies/strategyManager.js";
import { eventBus } from "./eventBus.js";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const AUDIT_MEMORY_LIMIT = 500;
// Unauthorised attempts: at most this many stored per minute, the rest only counted
const DENIED_PER_MINUTE = 10;
const RECONCILE_MS = 30000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Entity kind → table. Every table has the same shape: id, data (jsonb), timestamps. */
const TABLES = {
  server: "servers",
  group: "backend_groups",
  rule: "routing_rules",
  setting: "settings"
};
const ENTITIES = Object.keys(TABLES);

const MIGRATIONS = [
  {
    version: 1,
    name: "control plane and audit log",
    sql: (s) => `
      ${["servers", "backend_groups", "routing_rules", "settings"]
        .map(
          (t) => `CREATE TABLE ${s}.${t} (
            id text PRIMARY KEY,
            data jsonb NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
          );`
        )
        .join("\n")}
      CREATE TABLE ${s}.load_tests (
        id text PRIMARY KEY,
        data jsonb NOT NULL,
        started_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX load_tests_started_idx ON ${s}.load_tests (started_at DESC);
      CREATE TABLE ${s}.audit_log (
        id bigserial PRIMARY KEY,
        at timestamptz NOT NULL DEFAULT now(),
        instance text NOT NULL,
        actor text NOT NULL,
        client_ip text,
        user_agent text,
        method text NOT NULL,
        path text NOT NULL,
        route text,
        target text,
        status integer NOT NULL,
        outcome text NOT NULL,
        changes jsonb NOT NULL DEFAULT '[]'::jsonb,
        request jsonb
      );
      CREATE INDEX audit_log_outcome_idx ON ${s}.audit_log (outcome, id DESC);
      CREATE TABLE ${s}.meta (key text PRIMARY KEY, value jsonb NOT NULL);
    `
  },
  {
    version: 2,
    name: "dashboard users, request and health history, per-minute metrics",
    sql: (s) => `
      CREATE TABLE ${s}.users (
        username text PRIMARY KEY CHECK (username ~ '^[a-z0-9_.-]{3,40}$'),
        password_hash text NOT NULL,
        role text NOT NULL CHECK (role IN ('admin', 'viewer')),
        token_version integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        last_login_at timestamptz
      );
      CREATE TABLE ${s}.request_log (
        id bigserial PRIMARY KEY,
        at timestamptz NOT NULL,
        instance text NOT NULL,
        request_id text,
        method text NOT NULL,
        path text NOT NULL,
        status integer NOT NULL,
        server_id text,
        latency_ms real NOT NULL,
        success boolean NOT NULL,
        error text,
        retries smallint NOT NULL DEFAULT 0
      );
      CREATE INDEX request_log_at_idx ON ${s}.request_log (at DESC);
      CREATE INDEX request_log_server_idx ON ${s}.request_log (server_id, at DESC);
      CREATE INDEX request_log_status_idx ON ${s}.request_log (status, at DESC);
      CREATE TABLE ${s}.health_events (
        id bigserial PRIMARY KEY,
        at timestamptz NOT NULL DEFAULT now(),
        instance text NOT NULL,
        server_id text NOT NULL,
        healthy boolean NOT NULL,
        reason text,
        latency_ms real
      );
      CREATE INDEX health_events_server_idx ON ${s}.health_events (server_id, at DESC);
      CREATE INDEX health_events_at_idx ON ${s}.health_events (at DESC);
      CREATE TABLE ${s}.metrics_minute (
        minute timestamptz NOT NULL,
        instance text NOT NULL,
        server_id text NOT NULL,
        requests integer NOT NULL,
        errors integer NOT NULL,
        load_test_requests integer NOT NULL DEFAULT 0,
        latency_sum double precision NOT NULL,
        latency_max real NOT NULL,
        PRIMARY KEY (minute, instance, server_id)
      );
      CREATE INDEX metrics_minute_minute_idx ON ${s}.metrics_minute (minute DESC);
    `
  }
];

/** Copies a request body with any password/secret/token-like field replaced. */
function redactSecrets(value) {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, /pass|secret|token|key/i.test(k) ? "[redacted]" : redactSecrets(v)])
    );
  }
  return value;
}

/** JSON with sorted keys, so equal objects compare equal regardless of key order. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

const clone = (v) => JSON.parse(JSON.stringify(v));

/** Per-entity differences between two configuration snapshots. */
export function diffConfig(before, after) {
  const changes = [];
  for (const entity of ENTITIES) {
    const b = before[entity] || new Map();
    const a = after[entity] || new Map();
    for (const [id, data] of a) {
      const old = b.get(id);
      if (old === undefined || canonical(old) !== canonical(data)) {
        changes.push({ entity, id, op: "upsert", before: old ?? null, after: data });
      }
    }
    for (const [id, data] of b) {
      if (!a.has(id)) changes.push({ entity, id, op: "delete", before: data, after: null });
    }
  }
  return changes;
}

/**
 * Persistent control plane.
 *
 * The load balancer keeps its configuration (servers, backend groups, routing rules,
 * algorithm) in memory for the hot path, and mirrors it to Postgres (schema
 * `lb_config` by default) so it survives restarts and is shared by every replica:
 *
 *  - At boot the stored configuration is loaded before the server starts listening.
 *    An empty schema is seeded once from the built-in defaults (a marker row makes
 *    deleted defaults stay deleted).
 *  - Each successful admin request is diffed (before/after snapshot) and only the
 *    entities it changed are written, in one transaction with its audit-log row. The
 *    response is held until the commit; if the write fails the in-memory change is
 *    reverted and the client gets 503, so memory and database never diverge.
 *  - After a commit, a `config.changed` event tells other replicas which rows to reload.
 *    They apply them as a diff, keeping health, breaker and in-flight state intact.
 *
 * Runtime state (health, circuit breakers, active requests, draining, simulation) is
 * deliberately not persisted. Without LB_DATABASE_URL everything stays in memory and the
 * audit log keeps the most recent entries only.
 */
export class ControlPlane {
  constructor({
    serverPool = defaultServerPool,
    ruleEngine = defaultRuleEngine,
    strategyManager = defaultStrategyManager,
    options = config.controlPlane
  } = {}) {
    this.serverPool = serverPool;
    this.ruleEngine = ruleEngine;
    this.strategyManager = strategyManager;
    this.options = options;
    if (!/^[a-z_][a-z0-9_]*$/.test(options.schema)) {
      throw new Error(`Invalid control-plane schema name '${options.schema}'`);
    }
    this.schema = options.schema;
    this.db = null;
    this.state = options.databaseUrl ? "connecting" : "disabled";
    this.lastError = null;
    this.lastWriteAt = null;
    this.audit = [];
    this.nextLocalAuditId = 1;
    this.queue = Promise.resolve();
    this.auditQueue = Promise.resolve();
    this.denied = { windowStart: 0, inWindow: 0, suppressed: 0 };
    this.reconcileTimer = null;
    this.onHealthProbe = null;
  }

  get enabled() {
    return this.state === "ready";
  }

  status() {
    return {
      enabled: this.enabled,
      state: this.state,
      backend: this.enabled ? "postgres" : "memory",
      schema: this.options.databaseUrl ? this.schema : null,
      last_error: this.lastError,
      last_write_at: this.lastWriteAt
    };
  }

  t(entityOrTable) {
    return `${this.schema}.${TABLES[entityOrTable] || entityOrTable}`;
  }

  // ---------------------------------------------------------------------------
  // Snapshots and applying changes to memory
  // ---------------------------------------------------------------------------

  /** The persisted subset of the live configuration, keyed by entity and id. */
  capture() {
    return {
      server: new Map(
        this.serverPool.servers.map((s) => [
          s.server_id,
          { id: s.server_id, name: s.name, host: s.host, port: s.port, weight: s.weight, enabled: s.enabled }
        ])
      ),
      group: new Map([...this.ruleEngine.backendGroups.values()].map((g) => [g.name, clone(g)])),
      rule: new Map(this.ruleEngine.rules.map((r) => [r.id, clone(r)])),
      setting: new Map([["algorithm", { algorithm: this.strategyManager.getActiveAlgorithmId() }]])
    };
  }

  /** Applies one stored entity (or its deletion, when data is null) to the live state. */
  apply(entity, id, data) {
    try {
      if (entity === "server") {
        const existing = this.serverPool.getServerById(id);
        if (!data) {
          if (existing) this.serverPool.removeServer(id, { force: true });
        } else if (existing) {
          const { name, host, port, weight, enabled } = data;
          this.serverPool.updateServer(id, { name, host, port, weight, enabled });
        } else {
          const added = this.serverPool.addServer({ server_id: id, ...data });
          this.onHealthProbe?.(added);
        }
      } else if (entity === "group") {
        if (data) this.ruleEngine.backendGroups.set(id, clone(data));
        else this.ruleEngine.backendGroups.delete(id);
      } else if (entity === "rule") {
        const index = this.ruleEngine.rules.findIndex((r) => r.id === id);
        if (!data) {
          if (index >= 0) this.ruleEngine.rules.splice(index, 1);
        } else if (index >= 0) {
          this.ruleEngine.rules[index] = clone(data);
        } else {
          this.ruleEngine.rules.push(clone(data));
        }
        this.ruleEngine.sortRules();
      } else if (entity === "setting" && id === "algorithm" && data?.algorithm) {
        if (this.strategyManager.getActiveAlgorithmId() !== data.algorithm) {
          this.strategyManager.setAlgorithm(data.algorithm);
        }
      }
    } catch (err) {
      console.error(`[ControlPlane] could not apply ${entity} '${id}': ${err.message}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Boot: connect, migrate, seed or load
  // ---------------------------------------------------------------------------

  async init() {
    if (!this.options.databaseUrl) {
      console.log("[ControlPlane] LB_DATABASE_URL not set — configuration is kept in memory only.");
      return this.status();
    }
    this.db = new pg.Pool({
      connectionString: this.options.databaseUrl,
      max: 5,
      connectionTimeoutMillis: 3000,
      idleTimeoutMillis: 30000,
      // A stalled database must fail writes (503) instead of hanging admin requests
      query_timeout: 5000,
      application_name: `nexus-lb-${config.instanceId}`
    });
    // Idle clients can error when Postgres restarts; queries report their own errors
    this.db.on("error", (err) => {
      this.lastError = err.message;
    });

    const deadline = Date.now() + this.options.connectTimeoutMs;
    for (;;) {
      try {
        await this.db.query("SELECT 1");
        break;
      } catch (err) {
        this.lastError = err.message;
        if (Date.now() > deadline) {
          this.state = "unavailable";
          console.error(
            `[ControlPlane] database unreachable (${err.message}); running with in-memory configuration. Changes will not be persisted.`
          );
          return this.status();
        }
        await sleep(1000);
      }
    }

    await this.migrate();
    const summary = await this.seedOrLoad();
    this.state = "ready";
    this.lastError = null;
    eventBus.onRemote("config.changed", (event) => {
      this.exclusive(() => this.applyRemote(event.data?.changes || [])).catch((err) =>
        console.error(`[ControlPlane] reload after remote change failed: ${err.message}`)
      );
    });
    console.log(`[ControlPlane] ${summary}`);
    // Pub/sub can drop messages (Redis outage, reconnects, the gap before subscribing),
    // so replicas also re-read the store periodically and apply any difference
    this.reconcileTimer = setInterval(() => void this.reconcile(), RECONCILE_MS);
    this.reconcileTimer.unref?.();
    return this.status();
  }

  /** Loads the whole stored configuration and applies whatever differs from memory. */
  async reconcile() {
    if (!this.enabled) return 0;
    return this.exclusive(async () => {
      try {
        const stored = await this.readAll(this.db);
        const changes = diffConfig(this.capture(), stored);
        for (const c of changes) this.apply(c.entity, c.id, c.after);
        if (changes.length > 0) {
          console.log(`[ControlPlane] reconciled ${changes.length} change(s) missed from other replicas`);
        }
        return changes.length;
      } catch (err) {
        this.lastError = err.message;
        return 0;
      }
    });
  }

  async readAll(queryable) {
    const stored = {};
    for (const entity of ENTITIES) {
      const { rows } = await queryable.query(`SELECT id, data FROM ${this.t(entity)} ORDER BY created_at, id`);
      stored[entity] = new Map(rows.map((r) => [r.id, r.data]));
    }
    // Settings only ever change value; a setting missing from the store keeps its default
    for (const [id, v] of this.capture().setting) if (!stored.setting.has(id)) stored.setting.set(id, v);
    return stored;
  }

  async migrate() {
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      // Replicas booting together must not race on DDL
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`nexus-lb:${this.schema}:migrate`]);
      await client.query(`CREATE SCHEMA IF NOT EXISTS ${this.schema}`);
      await client.query(
        `CREATE TABLE IF NOT EXISTS ${this.schema}.schema_migrations (
          version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`
      );
      const { rows } = await client.query(`SELECT version FROM ${this.schema}.schema_migrations`);
      const applied = new Set(rows.map((r) => r.version));
      for (const m of MIGRATIONS) {
        if (applied.has(m.version)) continue;
        await client.query(m.sql(this.schema));
        await client.query(`INSERT INTO ${this.schema}.schema_migrations (version, name) VALUES ($1, $2)`, [
          m.version,
          m.name
        ]);
        console.log(`[ControlPlane] applied migration ${m.version} (${m.name})`);
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async seedOrLoad() {
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`nexus-lb:${this.schema}:seed`]);
      const seeded = (await client.query(`SELECT 1 FROM ${this.t("meta")} WHERE key = 'seeded'`)).rowCount > 0;

      if (!seeded) {
        // First boot against this schema: store the built-in defaults exactly once
        const snapshot = this.capture();
        for (const entity of ENTITIES) {
          for (const [id, data] of snapshot[entity]) await this.upsert(client, entity, id, data);
        }
        await client.query(`INSERT INTO ${this.t("meta")} (key, value) VALUES ('seeded', $1)`, [
          { at: new Date().toISOString(), instance: config.instanceId }
        ]);
        await client.query("COMMIT");
        return `seeded schema '${this.schema}' with the default configuration`;
      }

      const stored = await this.readAll(client);
      await client.query("COMMIT");

      const changes = diffConfig(this.capture(), stored);
      for (const c of changes) this.apply(c.entity, c.id, c.after);
      return `loaded configuration from '${this.schema}': ${stored.server.size} servers, ${stored.group.size} groups, ${stored.rule.size} rules, algorithm ${this.strategyManager.getActiveAlgorithmId()}`;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async upsert(client, entity, id, data) {
    await client.query(
      `INSERT INTO ${this.t(entity)} (id, data) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [id, JSON.stringify(data)]
    );
  }

  // ---------------------------------------------------------------------------
  // Writes
  // ---------------------------------------------------------------------------

  /** Runs `fn` after every earlier exclusive task: admin writes and remote reloads are serialized. */
  exclusive(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  /** Writes the changes and the audit row in one transaction. */
  async persist(changes, audit) {
    const client = await this.db.connect();
    let failure;
    try {
      await client.query("BEGIN");
      for (const c of changes) {
        if (c.op === "delete") await client.query(`DELETE FROM ${this.t(c.entity)} WHERE id = $1`, [c.id]);
        else await this.upsert(client, c.entity, c.id, c.after);
      }
      audit.id = await this.insertAudit(client, audit);
      await client.query("COMMIT");
      this.lastWriteAt = new Date().toISOString();
      this.lastError = null;
    } catch (err) {
      failure = err;
      await client.query("ROLLBACK").catch(() => {});
      this.lastError = err.message;
      throw err;
    } finally {
      // A connection that failed mid-transaction is discarded rather than reused
      client.release(failure);
    }
  }

  async insertAudit(queryable, a) {
    const { rows } = await queryable.query(
      `INSERT INTO ${this.t("audit_log")}
        (at, instance, actor, client_ip, user_agent, method, path, route, target, status, outcome, changes, request)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [
        a.at,
        a.instance,
        a.actor,
        a.client_ip,
        a.user_agent,
        a.method,
        a.path,
        a.route,
        a.target,
        a.status,
        a.outcome,
        JSON.stringify(a.changes),
        a.request === undefined ? null : JSON.stringify(a.request)
      ]
    );
    return Number(rows[0].id);
  }

  /** Stores an audit entry that has no configuration changes (best effort). */
  recordAudit(audit) {
    if (!this.enabled) {
      audit.id = this.nextLocalAuditId++;
      this.remember(audit);
      return;
    }
    // Queued, so audit ids follow the order in which requests finished
    this.auditQueue = this.auditQueue
      .then(() => this.insertAudit(this.db, audit))
      .then((id) => {
        audit.id = id;
        this.remember(audit);
      })
      .catch((err) => {
        this.lastError = err.message;
        audit.id = `local-${this.nextLocalAuditId++}`;
        this.remember(audit);
      });
  }

  /** Audits a rejected credential: sampled, without the request body. */
  recordDenied(req, status) {
    const now = Date.now();
    if (now - this.denied.windowStart >= 60000) {
      this.denied = { windowStart: now, inWindow: 0, suppressed: this.denied.suppressed };
    }
    if (this.denied.inWindow >= DENIED_PER_MINUTE) {
      this.denied.suppressed += 1;
      return;
    }
    this.denied.inWindow += 1;
    const audit = this.auditEntry(req, status, []);
    audit.request = undefined;
    audit.outcome = status === 401 || status === 403 ? "denied" : audit.outcome;
    if (this.denied.suppressed > 0) {
      audit.request = { suppressed_since_last: this.denied.suppressed };
      this.denied.suppressed = 0;
    }
    this.recordAudit(audit);
  }

  remember(audit) {
    this.audit.unshift(audit);
    if (this.audit.length > AUDIT_MEMORY_LIMIT) this.audit.length = AUDIT_MEMORY_LIMIT;
  }

  announce(changes) {
    const summary = changes.map((c) => `${c.op === "delete" ? "deleted" : "saved"} ${c.entity} ${c.id}`).join(", ");
    eventBus.emit("config.changed", `Configuration ${summary}`, {
      changes: changes.map(({ entity, id, op }) => ({ entity, id, op }))
    });
  }

  /** Reloads the rows another replica changed and applies them to memory. */
  async applyRemote(changes) {
    if (!this.enabled) return;
    for (const { entity, id } of changes) {
      if (!TABLES[entity]) continue;
      const { rows } = await this.db.query(`SELECT data FROM ${this.t(entity)} WHERE id = $1`, [id]);
      this.apply(entity, id, rows[0]?.data ?? null);
    }
  }

  /** A server removed by drain-first completion (no admin request involved). */
  removedBySystem(serverId) {
    const change = { entity: "server", id: serverId, op: "delete", before: null, after: null };
    const audit = this.auditEntry(
      { method: "SYSTEM", path: `drain-complete/${serverId}`, headers: {}, socket: {} },
      200,
      [change],
      { actor: "system", target: serverId, route: "drain-first removal" }
    );
    if (!this.enabled) return this.recordAudit(audit);
    this.exclusive(() => this.persist([change], audit))
      .then(() => {
        this.remember(audit);
        this.announce([change]);
      })
      .catch((err) => console.error(`[ControlPlane] could not persist removal of ${serverId}: ${err.message}`));
  }

  // ---------------------------------------------------------------------------
  // Express middleware for the management API
  // ---------------------------------------------------------------------------

  auditEntry(req, status, changes, extra = {}) {
    const header = (name) => {
      const v = req.headers?.[name];
      return typeof v === "string" ? v.slice(0, 200) : null;
    };
    const requestBody =
      req.body && typeof req.body === "object" && Object.keys(req.body).length > 0
        ? JSON.stringify(req.body).length <= 4000
          ? redactSecrets(req.body)
          : { truncated: true }
        : undefined;
    return {
      id: null,
      at: new Date().toISOString(),
      instance: config.instanceId,
      // Who: the dashboard user, or the API key holder (optionally naming itself)
      actor: extra.actor || req.auth?.actor || "anonymous",
      client_ip: req.ip || req.socket?.remoteAddress || null,
      user_agent: header("user-agent"),
      method: req.method,
      path: (req.originalUrl || req.path || "").split("?")[0],
      route: extra.route || (req.route ? `${req.baseUrl}${req.route.path}` : null),
      target: extra.target ?? (req.params?.serverId || req.params?.id || req.params?.name || req.params?.testId || null),
      status,
      outcome: status === 401 || status === 403 ? "denied" : status >= 200 && status < 300 ? "success" : "failed",
      changes: changes.map(({ entity, id, op, before, after }) => ({ entity, id, op, before, after })),
      request: requestBody
    };
  }

  /**
   * Wraps every mutating management request: serializes it with other writes, diffs the
   * configuration it changed, persists that with an audit row before the response is
   * sent, and reverts + answers 503 if persisting fails.
   */
  middleware() {
    return (req, res, next) => {
      if (!MUTATING.has(req.method)) return next();
      // Only authenticated administrators reach the write path (the auth middleware has
      // already answered 401/403 and recorded the attempt otherwise)
      if (req.auth?.role !== "admin") return next();
      this.exclusive(
        () =>
          new Promise((release) => {
            res.once("finish", release);
            res.once("close", release);
            const before = this.capture();
            const originalJson = res.json.bind(res);

            res.json = (body) => {
              res.json = originalJson;
              const status = res.statusCode;
              const ok = status >= 200 && status < 300;
              const changes = ok ? diffConfig(before, this.capture()) : [];
              const audit = this.auditEntry(req, status, changes);

              if (ok) {
                eventBus.emit("admin.action", `${req.method} ${audit.path}`, {
                  method: req.method,
                  path: audit.path,
                  status,
                  client: audit.client_ip,
                  changes: changes.length
                });
              }

              if (changes.length === 0 || !this.enabled) {
                this.recordAudit(audit);
                return originalJson(body);
              }

              this.persist(changes, audit)
                .then(() => {
                  this.remember(audit);
                  this.announce(changes);
                  originalJson(body);
                })
                .catch((err) => {
                  // Undo in reverse order so memory matches the database again
                  for (const c of [...changes].reverse()) this.apply(c.entity, c.id, c.before);
                  console.error(`[ControlPlane] change not saved, reverted: ${err.message}`);
                  audit.status = 503;
                  audit.outcome = "failed";
                  audit.id = `local-${this.nextLocalAuditId++}`;
                  audit.error = err.message;
                  this.remember(audit);
                  res.status(503);
                  originalJson({
                    success: false,
                    message: "Change not saved: the control-plane database is unavailable. Nothing was changed.",
                    data: { code: "PERSISTENCE_UNAVAILABLE" }
                  });
                });
              return res;
            };
            next();
          })
      );
    };
  }

  // ---------------------------------------------------------------------------
  // Reads: audit log and load-test history
  // ---------------------------------------------------------------------------

  /**
   * Audit entries, newest first, with cursor pagination (`before` = last id seen).
   * @param {{limit?: number, before?: number, outcome?: string, entity?: string}} q
   */
  async listAudit({ limit = 50, before, outcome, entity } = {}) {
    limit = Math.min(Math.max(1, limit), 200);
    if (this.enabled) {
      try {
        const { rows } = await this.db.query(
          `SELECT * FROM ${this.t("audit_log")}
           WHERE ($1::bigint IS NULL OR id < $1)
             AND ($2::text IS NULL OR outcome = $2)
             AND ($3::text IS NULL OR changes @> jsonb_build_array(jsonb_build_object('entity', $3::text)))
           ORDER BY id DESC LIMIT $4`,
          [before ?? null, outcome ?? null, entity ?? null, limit + 1]
        );
        const items = rows.slice(0, limit).map((r) => ({ ...r, id: Number(r.id), at: r.at.toISOString() }));
        return { items, next_cursor: rows.length > limit ? items[items.length - 1].id : null, source: "postgres" };
      } catch (err) {
        this.lastError = err.message;
      }
    }
    let items = this.audit.filter(
      (a) =>
        (!outcome || a.outcome === outcome) &&
        (!entity || a.changes.some((c) => c.entity === entity)) &&
        (before === undefined || (typeof a.id === "number" && a.id < before))
    );
    const page = items.slice(0, limit);
    return {
      items: page,
      next_cursor: items.length > limit ? page[page.length - 1].id : null,
      source: "memory"
    };
  }

  async saveLoadTest(snapshot) {
    if (!this.enabled || !snapshot?.testId) return;
    try {
      await this.db.query(
        `INSERT INTO ${this.t("load_tests")} (id, data, started_at) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`,
        [snapshot.testId, JSON.stringify(snapshot), snapshot.timestamps?.startedAt ?? null]
      );
    } catch (err) {
      this.lastError = err.message;
      console.error(`[ControlPlane] could not save load test ${snapshot.testId}: ${err.message}`);
    }
  }

  /** Stored load tests merged with this instance's (running ones win), newest first. */
  async loadTestHistory(local = [], limit = 20) {
    if (!this.enabled) return local;
    try {
      const { rows } = await this.db.query(
        `SELECT data FROM ${this.t("load_tests")} ORDER BY started_at DESC NULLS LAST LIMIT $1`,
        [limit]
      );
      const byId = new Map(rows.map((r) => [r.data.testId, r.data]));
      for (const t of local) byId.set(t.testId, t);
      return [...byId.values()]
        .sort((a, b) => Date.parse(b.timestamps?.startedAt || 0) - Date.parse(a.timestamps?.startedAt || 0))
        .slice(0, limit);
    } catch (err) {
      this.lastError = err.message;
      return local;
    }
  }

  async close() {
    clearInterval(this.reconcileTimer);
    if (this.db) await this.db.end().catch(() => {});
    this.db = null;
    if (this.state === "ready") this.state = "closed";
  }
}

export const controlPlane = new ControlPlane();
