/**
 * Security, authentication and history tests for the load balancer:
 * management authentication (API key, dashboard sessions, roles, lockout, revocation),
 * data-plane / management-plane separation, secret redaction, SSRF re-validation at
 * connect time, rule id validation, failure-simulation gating, the retry budget under a
 * failing cluster, production configuration checks, and the Postgres request/health
 * history (batching, exclusion of load-test traffic, rollups, paging, retention).
 *
 * Database-backed tests use a throwaway schema in TEST_DATABASE_URL and are skipped when
 * Postgres is unreachable.
 */
import assert from "node:assert/strict";
import http from "node:http";
import pg from "../load-balancer/node_modules/pg/lib/index.js";

const DB_URL = process.env.TEST_DATABASE_URL ?? "postgresql://nexus:nexus@localhost:5433/nexus_test";
const SCHEMA = `lb_security_test_${process.pid}`;
const KEY = "security-test-admin-key-0123456789";
const ADMIN_PASSWORD = "initial-admin-pass-1";

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`[✓ PASS] ${name}`);
  } catch (err) {
    results.push({ name, ok: false });
    console.log(`[✗ FAIL] ${name}\n   ${err.stack?.split("\n").slice(0, 4).join("\n   ")}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- database?
const admin = new pg.Client({ connectionString: DB_URL, connectionTimeoutMillis: 2000 });
let dbAvailable = true;
try {
  await admin.connect();
  await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
} catch (err) {
  dbAvailable = false;
  console.log(`[- note] Postgres not reachable (${err.message}): database tests are skipped`);
}
const q = async (sql, params) => (await admin.query(sql.replaceAll("S.", `${SCHEMA}.`), params)).rows;

// ---------------------------------------------------------------- failing backends
// Three backends that answer 503 to everything but /health, counting the hits
let backendHits = 0;
const backends = await Promise.all(
  [0, 1, 2].map(
    () =>
      new Promise((resolve) => {
        const srv = http.createServer((req, res) => {
          if (req.url === "/health") {
            res.writeHead(200, { "content-type": "application/json" });
            return res.end(JSON.stringify({ status: "healthy" }));
          }
          backendHits += 1;
          res.writeHead(503, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "overloaded" }));
        });
        srv.listen(0, "127.0.0.1", () => resolve(srv));
      })
  )
);
const backendPorts = backends.map((b) => b.address().port);

Object.assign(process.env, {
  BACKEND_SERVERS: backendPorts.map((p, i) => `server-${i + 1}:127.0.0.1:${p}`).join(","),
  ALLOWED_BACKEND_HOSTS: "127.0.0.1,localhost",
  ADMIN_API_KEY: KEY,
  REDIS_URL: "",
  RATE_LIMIT_ENABLED: "false",
  LB_DATABASE_URL: dbAvailable ? DB_URL : "",
  LB_DATABASE_SCHEMA: SCHEMA,
  LB_DATABASE_CONNECT_TIMEOUT_MS: "3000",
  DASHBOARD_ADMIN_PASSWORD: ADMIN_PASSWORD,
  LOGIN_MAX_FAILURES: "3",
  LOGIN_LOCKOUT_SECONDS: "60",
  PROXY_RETRY_BUDGET_RATIO: "0.1",
  PROXY_RETRY_BUDGET_MIN: "5",
  PROXY_RETRY_BACKOFF_MS: "1",
  CB_FAILURE_THRESHOLD: "100000",
  REQUEST_LOG_FLUSH_MS: "100000"
});

const { createApp } = await import("../load-balancer/src/app.js");
const { controlPlane } = await import("../load-balancer/src/services/controlPlane.js");
const { userStore } = await import("../load-balancer/src/services/userStore.js");
const { historyStore, HistoryStore } = await import("../load-balancer/src/services/historyStore.js");
const { metricsService } = await import("../load-balancer/src/services/metricsService.js");
const { serverPool } = await import("../load-balancer/src/core/serverPool.js");
const { config, productionConfigProblems } = await import("../load-balancer/src/config/servers.js");
const { RetryBudget, retryDelayMs, retryBudget } = await import("../load-balancer/src/proxy/retryBudget.js");
const { safeLookup } = await import("../load-balancer/src/utils/ssrfValidator.js");
const { redactUrl } = await import("../load-balancer/src/utils/redact.js");
const { signSession, verifySession } = await import("../load-balancer/src/utils/sessionToken.js");
const { INTERNAL_TRAFFIC_HEADER, INTERNAL_TRAFFIC_TOKEN } = await import("../load-balancer/src/utils/internalToken.js");

await controlPlane.init();
await userStore.init();
// Same hooks as server.js
metricsService.onRecorded = (item, options) => historyStore.recordRequest(item, options);
serverPool.onHealthTransition = (event) => historyStore.recordHealth(event);

const listen = (app) =>
  new Promise((resolve) => {
    const srv = http.createServer(app);
    srv.listen(0, "127.0.0.1", () => resolve(srv));
  });
const combined = await listen(createApp());
const proxyOnly = await listen(createApp({ role: "proxy" }));
const adminOnly = await listen(createApp({ role: "admin" }));
const base = (srv) => `http://127.0.0.1:${srv.address().port}`;
const API = `${base(combined)}/api/dashboard`;

async function call(method, path, { body, headers = {}, url = API } = {}) {
  const res = await fetch(`${url}${path}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual"
  });
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
}
const withKey = { "x-api-key": KEY };
const bearer = (token) => ({ authorization: `Bearer ${token}` });
const login = (username, password, ip = "203.0.113.10") =>
  call("POST", "/auth/login", { body: { username, password }, headers: { "x-client-ip": ip } });

// ================================================================ management authentication

await test("management reads need credentials; liveness is public and reveals nothing", async () => {
  assert.equal((await call("GET", "/servers")).status, 401);
  assert.equal((await call("GET", "/stream")).status, 401);
  assert.equal((await call("GET", "/servers", { headers: { "x-api-key": "wrong" } })).status, 401);
  assert.equal((await call("GET", "/servers", { headers: withKey })).status, 200);
  const health = await call("GET", "/health");
  assert.equal(health.status, 200);
  assert.deepEqual(health.body, { status: "ok" });
});

await test("the initial administrator is created from DASHBOARD_ADMIN_PASSWORD and can sign in", async () => {
  const ok = await login("admin", ADMIN_PASSWORD);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.data.user.role, "admin");
  const me = await call("GET", "/auth/me", { headers: bearer(ok.body.data.token) });
  assert.deepEqual([me.body.data.username, me.body.data.role, me.body.data.kind], ["admin", "admin", "session"]);
  if (dbAvailable) {
    const [row] = await q("SELECT password_hash, role FROM S.users WHERE username = 'admin'");
    assert.match(row.password_hash, /^scrypt\$/);
    assert.ok(!row.password_hash.includes(ADMIN_PASSWORD), "password is not stored in clear text");
  }
});

await test("wrong passwords are rejected identically for unknown users and lock out after repeated failures", async () => {
  const unknown = await login("nobody", "whatever-password", "203.0.113.20");
  const wrong = await login("admin", "not-the-password", "203.0.113.20");
  assert.equal(unknown.status, 401);
  assert.equal(wrong.status, 401);
  assert.equal(unknown.body.message, wrong.body.message);
  await login("admin", "not-the-password", "203.0.113.20");
  const locked = await login("admin", "not-the-password", "203.0.113.20");
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get("retry-after")) > 0);
  // Even the right password is refused from that client while locked…
  assert.equal((await login("admin", ADMIN_PASSWORD, "203.0.113.20")).status, 429);
  // …but the account is not locked for everyone else
  assert.equal((await login("admin", ADMIN_PASSWORD, "203.0.113.21")).status, 200);
});

await test("session tokens: tampering, expiry and a wrong secret are rejected", async () => {
  const token = signSession({ username: "admin", role: "admin", version: 0 }, config.auth.sessionSecret, 60);
  assert.equal(verifySession(token, config.auth.sessionSecret).sub, "admin");
  const [payload, sig] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ sub: "admin", role: "admin", ver: 0, exp: 9e9 })).toString("base64url");
  assert.equal(verifySession(`${forged}.${sig}`, config.auth.sessionSecret), null);
  assert.equal(verifySession(token, "another-secret"), null);
  assert.equal(verifySession(signSession({ username: "admin", role: "admin", version: 0 }, config.auth.sessionSecret, -1), config.auth.sessionSecret), null);
  assert.equal((await call("GET", "/servers", { headers: bearer(`${forged}.${sig}`) })).status, 401);
  assert.ok(payload);
});

let viewerToken;
await test("viewers can read but not change anything; admins manage users", async () => {
  const adminToken = (await login("admin", ADMIN_PASSWORD, "203.0.113.30")).body.data.token;
  const created = await call("POST", "/users", {
    headers: bearer(adminToken),
    body: { username: "olivia", password: "viewer-password-1", role: "viewer" }
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  viewerToken = (await login("olivia", "viewer-password-1", "203.0.113.31")).body.data.token;

  assert.equal((await call("GET", "/servers", { headers: bearer(viewerToken) })).status, 200);
  const denied = await call("PUT", "/algorithm", { headers: bearer(viewerToken), body: { algorithm: "random" } });
  assert.equal(denied.status, 403);
  assert.equal((await call("GET", "/users", { headers: bearer(viewerToken) })).status, 403);
  assert.equal(config && (await call("GET", "/algorithm", { headers: withKey })).body.data.algorithm !== "random", true);

  // Validation, uniqueness and last-admin protection
  assert.equal((await call("POST", "/users", { headers: bearer(adminToken), body: { username: "X", password: "short", role: "root" } })).status, 400);
  assert.equal((await call("POST", "/users", { headers: bearer(adminToken), body: { username: "olivia", password: "viewer-password-1", role: "viewer" } })).status, 409);
  assert.equal((await call("PUT", "/users/admin", { headers: bearer(adminToken), body: { role: "viewer" } })).status, 409);
  assert.equal((await call("DELETE", "/users/admin", { headers: bearer(adminToken) })).status, 409);
});

await test("changing a password or role revokes existing sessions", async () => {
  const changed = await call("POST", "/auth/password", {
    headers: bearer(viewerToken),
    body: { current_password: "viewer-password-1", new_password: "viewer-password-2" }
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal((await call("GET", "/servers", { headers: bearer(viewerToken) })).status, 401, "old token revoked");
  const fresh = changed.body.data.token;
  assert.equal((await call("GET", "/servers", { headers: bearer(fresh) })).status, 200);
  assert.equal((await login("olivia", "viewer-password-1", "203.0.113.32")).status, 401);
  assert.equal((await login("olivia", "viewer-password-2", "203.0.113.32")).status, 200);
  const wrongCurrent = await call("POST", "/auth/password", {
    headers: bearer(fresh),
    body: { current_password: "nope-nope-nope", new_password: "viewer-password-3" }
  });
  assert.equal(wrongCurrent.status, 403);

  // Role change by an admin also revokes
  await call("PUT", "/users/olivia", { headers: withKey, body: { role: "admin" } });
  assert.equal((await call("GET", "/servers", { headers: bearer(fresh) })).status, 401);
  assert.equal((await call("DELETE", "/users/olivia", { headers: withKey })).status, 200);
  assert.equal((await login("olivia", "viewer-password-2", "203.0.113.33")).status, 401);
});

await test("audit rows name the real user and never contain passwords", async () => {
  if (!dbAvailable) return;
  const adminToken = (await login("admin", ADMIN_PASSWORD, "203.0.113.40")).body.data.token;
  await call("POST", "/users", { headers: bearer(adminToken), body: { username: "audited", password: "audited-password-1", role: "viewer" } });
  await sleep(150);
  const [row] = await q("SELECT actor, request FROM S.audit_log WHERE route = '/api/dashboard/users' ORDER BY id DESC LIMIT 1");
  assert.equal(row.actor, "admin");
  assert.equal(row.request.password, "[redacted]");
  const all = await q("SELECT request::text AS r FROM S.audit_log");
  assert.ok(all.every((r) => !String(r.r).includes("audited-password-1")));
  const logins = await q("SELECT actor, outcome FROM S.audit_log WHERE route = '/api/dashboard/auth/login' ORDER BY id");
  assert.ok(logins.some((l) => l.outcome === "denied") && logins.some((l) => l.outcome === "success"));
  await call("DELETE", "/users/audited", { headers: withKey });
});

// ================================================================ plane separation

await test("the public proxy listener never serves the management API (and the admin one never proxies)", async () => {
  const viaProxy = await call("GET", "/servers", { headers: withKey, url: `${base(proxyOnly)}/api/dashboard` });
  assert.equal(viaProxy.status, 404);
  assert.equal((await call("GET", "/health", { url: `${base(proxyOnly)}/api/dashboard` })).status, 404);
  const viaAdmin = await call("GET", "/servers", { headers: withKey, url: `${base(adminOnly)}/api/dashboard` });
  assert.equal(viaAdmin.status, 200);
  assert.equal((await call("GET", "/api/products", { url: base(adminOnly) })).status, 404);
  assert.equal((await call("GET", "/health", { url: base(adminOnly) })).status, 307);
});

// ================================================================ hardening

await test("credential-like query parameters are redacted before requests are logged", async () => {
  assert.equal(redactUrl("/api/orders/stream?ticket=abc123&x=1"), "/api/orders/stream?ticket=[redacted]&x=1");
  assert.equal(redactUrl("/a?access_token=t&Token=u&page=2"), "/a?access_token=[redacted]&Token=[redacted]&page=2");
  assert.equal(redactUrl("/plain/path"), "/plain/path");
  await fetch(`${base(proxyOnly)}/api/orders/stream?ticket=super-secret-ticket`).then((r) => r.text());
  assert.ok(metricsService.recentRequests.every((r) => !r.path.includes("super-secret-ticket")));
});

await test("connections re-validate resolved addresses (DNS rebinding to metadata is refused)", async () => {
  const lookup = (host) => new Promise((resolve) => safeLookup(host, {}, (err, address) => resolve({ err, address })));
  const meta = await lookup("169.254.169.254");
  assert.equal(meta.err?.code, "EPROHIBITED");
  assert.equal((await lookup("127.0.0.1")).address, "127.0.0.1");
  const all = await new Promise((resolve) => safeLookup("localhost", { all: true }, (err, list) => resolve({ err, list })));
  assert.ok(!all.err && Array.isArray(all.list));
});

await test("rule ids and names with control characters are rejected", async () => {
  const bad = await call("POST", "/routes", {
    headers: withKey,
    body: { id: "evil\r\nset-cookie: x=1", name: "Evil", priority: 50, type: "path", match: { path: "/x", matchType: "prefix" }, targetGroup: "default" }
  });
  assert.equal(bad.status, 400);
  const badName = await call("POST", "/routes", {
    headers: withKey,
    body: { name: "line\nbreak", priority: 51, type: "path", match: { path: "/y", matchType: "prefix" }, targetGroup: "default" }
  });
  assert.equal(badName.status, 400);
});

await test("failure simulation can be switched off entirely", async () => {
  config.simulation.enabled = false;
  try {
    const res = await call("POST", "/servers/server-1/simulation", { headers: withKey, body: { failure_rate: 50 } });
    assert.equal(res.status, 403);
    assert.equal(res.body.data.code, "SIMULATION_DISABLED");
  } finally {
    config.simulation.enabled = true;
  }
  const invalid = await call("POST", "/servers/server-1/simulation", { headers: withKey, body: { failure_rate: 150 } });
  assert.equal(invalid.status, 400);
});

await test("production refuses unsafe configuration with a clear message", async () => {
  const problems = productionConfigProblems({ NODE_ENV: "production", ADMIN_API_KEY: "short" });
  assert.ok(problems.some((p) => p.includes("at least 16")));
  assert.ok(problems.some((p) => p.startsWith("SESSION_SECRET")));
  assert.ok(problems.some((p) => p.startsWith("LB_DATABASE_URL")));
  assert.deepEqual(productionConfigProblems({ NODE_ENV: "development" }), []);
  assert.deepEqual(
    productionConfigProblems({ NODE_ENV: "production", ADMIN_API_KEY: "x".repeat(32), SESSION_SECRET: "s", LB_DATABASE_URL: "postgres://x" }),
    []
  );
});

// ================================================================ retries

await test("retry budget caps retries at the configured share of traffic, with a floor", async () => {
  let now = 0;
  const budget = new RetryBudget({ ratio: 0.2, minRetries: 3, windowMs: 1000, now: () => now });
  for (let i = 0; i < 3; i++) assert.equal(budget.tryAcquire(), true, "floor allows a few retries when idle");
  assert.equal(budget.tryAcquire(), false);
  for (let i = 0; i < 100; i++) budget.recordRequest();
  let granted = 0;
  for (let i = 0; i < 100; i++) granted += budget.tryAcquire() ? 1 : 0;
  assert.equal(granted, 17, "20% of 100 requests minus the 3 already used");
  now = 2500; // two windows later everything has aged out
  assert.equal(budget.status().window_retries, 0);
  for (let i = 0; i < 50; i++) {
    const d = retryDelayMs(2, 25);
    assert.ok(d >= 25 && d < 75, `jittered delay ${d}`);
  }
  assert.equal(retryDelayMs(1, 0), 0);
  assert.equal(retryDelayMs(2, 25, () => 0.9999999), 74, "upper bound stays exclusive");
  assert.equal(retryDelayMs(2, 25, () => 0), 25);
});

await test("a cluster where every backend fails does not trigger a retry storm", async () => {
  backendHits = 0;
  const deniedBefore = retryBudget.denied;
  const total = 200;
  const statuses = [];
  for (let i = 0; i < total; i++) {
    const res = await fetch(`${base(proxyOnly)}/api/items/${i}`);
    statuses.push(res.status);
    await res.arrayBuffer();
  }
  assert.ok(statuses.every((s) => s === 503));
  // Without a budget each GET would be tried on all 3 backends (600 hits)
  const ceiling = total * (1 + 0.1) + 5 + 2;
  assert.ok(backendHits <= ceiling, `backend hits ${backendHits} exceed ${ceiling}`);
  assert.ok(backendHits >= total);
  assert.ok(retryBudget.denied > deniedBefore, "budget denied retries");
});

// ================================================================ history (Postgres)

await test("request history: batched writes, load-test traffic excluded but counted, filters and paging", async () => {
  if (!dbAvailable) return;
  await historyStore.flushRequests();
  await historyStore.flushRollups();
  await q("DELETE FROM S.request_log");
  await q("DELETE FROM S.metrics_minute");

  for (let i = 0; i < 30; i++) await fetch(`${base(proxyOnly)}/api/history-${i}`).then((r) => r.arrayBuffer());
  for (let i = 0; i < 10; i++) {
    await fetch(`${base(proxyOnly)}/api/loadtest-${i}`, { headers: { [INTERNAL_TRAFFIC_HEADER]: INTERNAL_TRAFFIC_TOKEN } }).then((r) => r.arrayBuffer());
  }
  assert.equal((await q("SELECT count(*)::int AS n FROM S.request_log"))[0].n, 0, "nothing written on the request path");
  await historyStore.flushRequests();
  await historyStore.flushRollups();

  const logged = await q("SELECT path FROM S.request_log");
  assert.equal(logged.length, 30);
  assert.ok(logged.every((r) => !r.path.includes("loadtest")));
  const [roll] = await q("SELECT SUM(requests)::int AS r, SUM(load_test_requests)::int AS lt, SUM(errors)::int AS e FROM S.metrics_minute");
  assert.deepEqual([roll.r, roll.lt, roll.e], [40, 10, 40]);

  const page1 = await call("GET", "/request-log?limit=20&status=5xx", { headers: withKey });
  assert.equal(page1.status, 200, JSON.stringify(page1.body));
  assert.equal(page1.body.data.items.length, 20);
  const page2 = await call("GET", `/request-log?limit=20&status=5xx&before=${page1.body.data.next_cursor}`, { headers: withKey });
  assert.equal(page2.body.data.items.length, 10);
  assert.equal(page2.body.data.next_cursor, null);
  const search = await call("GET", "/request-log?search=history-7", { headers: withKey });
  assert.deepEqual(search.body.data.items.map((r) => r.path), ["/api/history-7"]);
  assert.equal((await call("GET", "/request-log?status=abc", { headers: withKey })).status, 400);

  const history = await call("GET", "/metrics/history?minutes=60", { headers: withKey });
  assert.equal(history.status, 200);
  assert.equal(history.body.data.points.reduce((n, p) => n + p.requests, 0), 40);
});

await test("the request log queue is bounded: overflow is dropped and counted", async () => {
  const small = new HistoryStore({
    controlPlane: { enabled: true, schema: SCHEMA, db: null },
    options: { ...config.history, maxQueue: 5 }
  });
  for (let i = 0; i < 8; i++) {
    small.recordRequest({ timestamp: new Date().toISOString(), method: "GET", path: "/x", status_code: 200, response_time_ms: 1, success: true });
  }
  assert.equal(small.requests.length, 5);
  assert.equal(small.status().dropped, 3);
});

await test("health transitions are stored with the failure reason", async () => {
  const srv = serverPool.getServerById("server-3");
  serverPool.recordHealthProbe("server-3", false, { decisive: true, reason: "ECONNREFUSED", latencyMs: 2 });
  serverPool.recordHealthProbe("server-3", true, { decisive: true, latencyMs: 1 });
  assert.equal(srv.lastFailure.reason, "ECONNREFUSED");
  const res = await call("GET", "/health-history?serverId=server-3", { headers: withKey });
  assert.equal(res.status, 200);
  const [recovered, failed] = res.body.data.items;
  assert.equal(recovered.healthy, true);
  assert.equal(failed.healthy, false);
  assert.equal(failed.reason, "ECONNREFUSED");
  assert.equal(res.body.data.source, dbAvailable ? "database" : "memory");
  const servers = await call("GET", "/servers", { headers: withKey });
  assert.equal(servers.body.data.find((s) => s.server_id === "server-3").health.last_failure.reason, "ECONNREFUSED");
});

await test("retention pruning deletes old rows, one replica at a time", async () => {
  if (!dbAvailable) return;
  await q("INSERT INTO S.request_log (at, instance, method, path, status, latency_ms, success) VALUES (now() - interval '30 days', 'old', 'GET', '/old', 200, 1, true)");
  await q("INSERT INTO S.health_events (at, instance, server_id, healthy) VALUES (now() - interval '90 days', 'old', 'server-1', true)");
  const holder = new pg.Client({ connectionString: DB_URL });
  await holder.connect();
  await holder.query("BEGIN");
  await holder.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`nexus-lb:${SCHEMA}:prune`]);
  assert.equal(await historyStore.prune(), null, "another replica holds the lock");
  await holder.query("ROLLBACK");
  await holder.end();
  assert.ok((await historyStore.prune()) >= 2);
  assert.equal((await q("SELECT count(*)::int AS n FROM S.request_log WHERE instance = 'old'"))[0].n, 0);
  assert.equal((await q("SELECT count(*)::int AS n FROM S.health_events WHERE instance = 'old'"))[0].n, 0);
});

// ---------------------------------------------------------------- teardown
for (const srv of [combined, proxyOnly, adminOnly, ...backends]) srv.close();
userStore.close();
await controlPlane.close();
if (dbAvailable) {
  await controlPlane.db?.end().catch(() => {});
  await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await admin.end();
}
const failed = results.filter((r) => !r.ok);
console.log("\n=======================================================");
if (failed.length === 0) console.log(` ALL ${results.length} SECURITY & HISTORY TESTS PASSED!`);
else console.error(` ${failed.length} OF ${results.length} SECURITY & HISTORY TESTS FAILED!`);
console.log("=======================================================\n");
process.exit(failed.length === 0 ? 0 : 1);
