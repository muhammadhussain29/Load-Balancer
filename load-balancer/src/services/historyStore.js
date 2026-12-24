import { config } from "../config/servers.js";
import { controlPlane as defaultControlPlane } from "./controlPlane.js";

const BATCH_ROWS = 500;
const ROLLUP_FLUSH_MS = 10000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;
const HEALTH_MEMORY = 300;

const minuteOf = (iso) => {
  const d = new Date(iso);
  d.setUTCSeconds(0, 0);
  return d.toISOString();
};

/**
 * Durable traffic and health history, written off the request path.
 *
 * - Request log: one row per proxied request (load-test traffic excluded; it is counted in
 *   the rollups only). Rows queue in memory and are written in multi-row INSERTs every
 *   REQUEST_LOG_FLUSH_MS. The queue is bounded: under overload the newest rows are
 *   dropped and counted rather than slowing the proxy or exhausting memory.
 * - Per-minute rollups per server (requests, errors, load-test requests, latency sum/max),
 *   merged additively, so several replicas and partial flushes add up correctly.
 * - Health transitions with the failing probe's reason (also kept in a memory ring).
 * - Retention: rows older than the configured days are pruned hourly by one replica
 *   (advisory lock).
 *
 * Without the control-plane database everything stays in memory only.
 */
export class HistoryStore {
  constructor({ controlPlane = defaultControlPlane, options = config.history } = {}) {
    this.cp = controlPlane;
    this.options = options;
    this.requests = [];
    this.rollups = new Map();
    this.health = [];
    this.healthMemory = [];
    this.dropped = 0;
    this.written = 0;
    this.writeErrors = 0;
    this.lastError = null;
    this.flushing = null;
    this.timers = [];
  }

  get enabled() {
    return this.cp.enabled;
  }

  t(name) {
    return `${this.cp.schema}.${name}`;
  }

  start() {
    const every = (ms, fn) => {
      const timer = setInterval(() => void fn().catch(() => {}), ms);
      timer.unref?.();
      this.timers.push(timer);
    };
    every(this.options.flushIntervalMs, () => this.flushRequests());
    every(ROLLUP_FLUSH_MS, () => this.flushRollups());
    every(PRUNE_EVERY_MS, () => this.prune());
  }

  async stop() {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    await Promise.allSettled([this.flushRequests(), this.flushRollups(), this.flushHealth()]);
  }

  // ------------------------------------------------------------ recording (sync, O(1))

  /** Called for every recorded request (proxy, rate limiter, WebSocket upgrades). */
  recordRequest(item, { internal = false } = {}) {
    const minute = minuteOf(item.timestamp);
    const serverId = item.selected_backend || "-";
    const key = `${minute}|${serverId}`;
    let roll = this.rollups.get(key);
    if (!roll) {
      roll = { minute, serverId, requests: 0, errors: 0, loadTest: 0, latencySum: 0, latencyMax: 0 };
      this.rollups.set(key, roll);
    }
    roll.requests += 1;
    if (!item.success && !item.rate_limited) roll.errors += 1;
    if (internal) roll.loadTest += 1;
    roll.latencySum += item.response_time_ms;
    roll.latencyMax = Math.max(roll.latencyMax, item.response_time_ms);

    if (internal || !this.enabled || !this.options.requestLogEnabled) return;
    if (this.requests.length >= this.options.maxQueue) {
      this.dropped += 1;
      return;
    }
    this.requests.push(item);
  }

  /** Called on every health state transition. */
  recordHealth({ serverId, healthy, reason = null, latencyMs = null }) {
    const event = {
      at: new Date().toISOString(),
      instance: config.instanceId,
      server_id: serverId,
      healthy,
      reason,
      latency_ms: latencyMs
    };
    this.healthMemory.unshift(event);
    if (this.healthMemory.length > HEALTH_MEMORY) this.healthMemory.length = HEALTH_MEMORY;
    if (!this.enabled) return;
    this.health.push(event);
    void this.flushHealth();
  }

  // ------------------------------------------------------------ writing

  async flushRequests() {
    if (!this.enabled || this.requests.length === 0) return;
    if (this.flushing) return this.flushing;
    this.flushing = (async () => {
      try {
        while (this.requests.length > 0) {
          const batch = this.requests.splice(0, BATCH_ROWS);
          const col = (fn) => batch.map(fn);
          try {
            await this.cp.db.query(
              `INSERT INTO ${this.t("request_log")}
                 (at, instance, request_id, method, path, status, server_id, latency_ms, success, error, retries)
               SELECT * FROM unnest($1::timestamptz[], $2::text[], $3::text[], $4::text[], $5::text[],
                 $6::int[], $7::text[], $8::real[], $9::boolean[], $10::text[], $11::smallint[])`,
              [
                col((r) => r.timestamp),
                col(() => config.instanceId),
                col((r) => r.request_id ?? null),
                col((r) => r.method),
                col((r) => String(r.path).slice(0, 2048)),
                col((r) => r.status_code),
                col((r) => r.selected_backend ?? null),
                col((r) => r.response_time_ms),
                col((r) => Boolean(r.success)),
                col((r) => (r.error ? String(r.error).slice(0, 500) : null)),
                col((r) => Math.min(r.retries || 0, 32767))
              ]
            );
            this.written += batch.length;
          } catch (err) {
            // The batch is lost (bounded memory beats unbounded retry); counted and reported
            this.writeErrors += 1;
            this.dropped += batch.length;
            this.lastError = err.message;
            return;
          }
        }
      } finally {
        this.flushing = null;
      }
    })();
    return this.flushing;
  }

  async flushRollups() {
    if (!this.enabled || this.rollups.size === 0) return;
    const rows = [...this.rollups.values()];
    this.rollups.clear();
    const col = (fn) => rows.map(fn);
    try {
      await this.cp.db.query(
        `INSERT INTO ${this.t("metrics_minute")}
           (minute, instance, server_id, requests, errors, load_test_requests, latency_sum, latency_max)
         SELECT * FROM unnest($1::timestamptz[], $2::text[], $3::text[], $4::int[], $5::int[], $6::int[],
           $7::float8[], $8::real[])
         ON CONFLICT (minute, instance, server_id) DO UPDATE SET
           requests = ${this.t("metrics_minute")}.requests + EXCLUDED.requests,
           errors = ${this.t("metrics_minute")}.errors + EXCLUDED.errors,
           load_test_requests = ${this.t("metrics_minute")}.load_test_requests + EXCLUDED.load_test_requests,
           latency_sum = ${this.t("metrics_minute")}.latency_sum + EXCLUDED.latency_sum,
           latency_max = GREATEST(${this.t("metrics_minute")}.latency_max, EXCLUDED.latency_max)`,
        [
          col((r) => r.minute),
          col(() => config.instanceId),
          col((r) => r.serverId),
          col((r) => r.requests),
          col((r) => r.errors),
          col((r) => r.loadTest),
          col((r) => r.latencySum),
          col((r) => r.latencyMax)
        ]
      );
    } catch (err) {
      this.writeErrors += 1;
      this.lastError = err.message;
    }
  }

  /**
   * Health writes are chained: concurrent inserts on different pool connections could
   * otherwise commit out of order, and a reader could miss a write still in flight.
   * writeHealth never rejects, so the chain never breaks.
   */
  flushHealth() {
    this.healthFlush = (this.healthFlush || Promise.resolve()).then(() => this.writeHealth());
    return this.healthFlush;
  }

  async writeHealth() {
    if (!this.enabled || this.health.length === 0) return;
    const rows = this.health.splice(0);
    const col = (fn) => rows.map(fn);
    try {
      await this.cp.db.query(
        `INSERT INTO ${this.t("health_events")} (at, instance, server_id, healthy, reason, latency_ms)
         SELECT * FROM unnest($1::timestamptz[], $2::text[], $3::text[], $4::boolean[], $5::text[], $6::real[])`,
        [
          col((r) => r.at),
          col((r) => r.instance),
          col((r) => r.server_id),
          col((r) => r.healthy),
          col((r) => r.reason),
          col((r) => r.latency_ms)
        ]
      );
    } catch (err) {
      this.writeErrors += 1;
      this.lastError = err.message;
    }
  }

  /** Deletes rows past their retention; one replica at a time. @returns rows deleted or null */
  async prune() {
    if (!this.enabled) return null;
    const client = await this.cp.db.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query("SELECT pg_try_advisory_xact_lock(hashtext($1)) AS ok", [
        `nexus-lb:${this.cp.schema}:prune`
      ]);
      if (!rows[0].ok) {
        await client.query("ROLLBACK");
        return null;
      }
      let deleted = 0;
      for (const [table, column, days] of [
        ["request_log", "at", this.options.requestRetentionDays],
        ["health_events", "at", this.options.healthRetentionDays],
        ["metrics_minute", "minute", this.options.metricsRetentionDays]
      ]) {
        const result = await client.query(
          `DELETE FROM ${this.t(table)} WHERE ${column} < now() - make_interval(days => $1)`,
          [days]
        );
        deleted += result.rowCount;
      }
      await client.query("COMMIT");
      return deleted;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      this.lastError = err.message;
      return null;
    } finally {
      client.release();
    }
  }

  // ------------------------------------------------------------ reading

  status() {
    return {
      enabled: this.enabled,
      request_log: this.enabled && this.options.requestLogEnabled,
      queued: this.requests.length,
      written: this.written,
      dropped: this.dropped,
      write_errors: this.writeErrors,
      last_error: this.lastError,
      retention_days: {
        requests: this.options.requestRetentionDays,
        health: this.options.healthRetentionDays,
        metrics: this.options.metricsRetentionDays
      }
    };
  }

  /** Health transitions, newest first; Postgres (all replicas) or this instance's memory. */
  async healthHistory({ serverId, limit = 100 } = {}) {
    if (!this.enabled) {
      const items = this.healthMemory.filter((e) => !serverId || e.server_id === serverId).slice(0, limit);
      return { items, source: "memory" };
    }
    await this.flushHealth();
    const params = [limit];
    let where = "";
    if (serverId) {
      params.push(serverId);
      where = "WHERE server_id = $2";
    }
    const { rows } = await this.cp.db.query(
      `SELECT id, at, instance, server_id, healthy, reason, latency_ms FROM ${this.t("health_events")}
       ${where} ORDER BY at DESC, id DESC LIMIT $1`,
      params
    );
    return {
      items: rows.map((r) => ({ ...r, id: Number(r.id), at: r.at.toISOString() })),
      source: "database"
    };
  }

  /**
   * Stored request log with filters and keyset paging (`before` = last id seen).
   * @returns {Promise<{items: Object[], next_cursor: number|null, source: string}>}
   */
  async requestLog({ limit = 50, before, serverId, status, method, search, from, to } = {}) {
    const where = [];
    const params = [];
    const add = (sql, value) => {
      params.push(value);
      where.push(sql.replace("?", `$${params.length}`));
    };
    if (before) add("id < ?", before);
    if (serverId) add("server_id = ?", serverId);
    if (method) add("method = ?", method);
    if (status === "2xx" || status === "3xx" || status === "4xx" || status === "5xx") {
      const base = Number(status[0]) * 100;
      add("status >= ?", base);
      add("status < ?", base + 100);
    } else if (status === "error") {
      where.push("success = false");
    } else if (status) {
      add("status = ?", Number(status));
    }
    if (search) add("path ILIKE ?", `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    if (from) add("at >= ?", from);
    if (to) add("at <= ?", to);
    params.push(limit + 1);
    const { rows } = await this.cp.db.query(
      `SELECT id, at, instance, request_id, method, path, status, server_id, latency_ms, success, error, retries
       FROM ${this.t("request_log")} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY id DESC LIMIT $${params.length}`,
      params
    );
    const more = rows.length > limit;
    const items = rows.slice(0, limit).map((r) => ({ ...r, id: Number(r.id), at: r.at.toISOString() }));
    return { items, next_cursor: more ? items[items.length - 1].id : null, source: "database" };
  }

  /**
   * Traffic over time from the per-minute rollups (all replicas).
   * @param {{minutes: number}} options  window size (bucket: 1 min up to 6 h, then 1 h)
   */
  async metricsHistory({ minutes = 60 } = {}) {
    await this.flushRollups();
    const bucket = minutes <= 360 ? "1 minute" : "1 hour";
    const { rows } = await this.cp.db.query(
      `SELECT date_bin($2::interval, minute, '2000-01-01') AS bucket,
              SUM(requests)::int AS requests, SUM(errors)::int AS errors,
              SUM(load_test_requests)::int AS load_test_requests,
              CASE WHEN SUM(requests) > 0 THEN SUM(latency_sum) / SUM(requests) ELSE 0 END AS avg_latency_ms,
              MAX(latency_max) AS max_latency_ms
       FROM ${this.t("metrics_minute")}
       WHERE minute >= now() - make_interval(mins => $1)
       GROUP BY bucket ORDER BY bucket`,
      [minutes, bucket]
    );
    const { rows: byServer } = await this.cp.db.query(
      `SELECT server_id, SUM(requests)::int AS requests, SUM(errors)::int AS errors,
              CASE WHEN SUM(requests) > 0 THEN SUM(latency_sum) / SUM(requests) ELSE 0 END AS avg_latency_ms
       FROM ${this.t("metrics_minute")}
       WHERE minute >= now() - make_interval(mins => $1)
       GROUP BY server_id ORDER BY requests DESC`,
      [minutes]
    );
    return {
      bucket,
      points: rows.map((r) => ({
        at: r.bucket.toISOString(),
        requests: r.requests,
        errors: r.errors,
        load_test_requests: r.load_test_requests,
        avg_latency_ms: Number(Number(r.avg_latency_ms).toFixed(2)),
        max_latency_ms: Number(r.max_latency_ms)
      })),
      by_server: byServer.map((r) => ({
        server_id: r.server_id,
        requests: r.requests,
        errors: r.errors,
        avg_latency_ms: Number(Number(r.avg_latency_ms).toFixed(2))
      }))
    };
  }
}

export const historyStore = new HistoryStore();
