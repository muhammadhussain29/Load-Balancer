/**
 * Control plane tests: persistence of the load balancer's configuration in Postgres,
 * the admin audit log, reloads across replicas, behaviour during a database outage,
 * and the live dashboard stream.
 *
 * Runs against the test database (TEST_DATABASE_URL, default localhost:5433/nexus_test)
 * in a throwaway schema; reported as skipped when Postgres is unreachable
 * (start it with `docker compose up -d postgres`).
 */
import assert from "node:assert/strict";
import http from "node:http";
import pg from "../load-balancer/node_modules/pg/lib/index.js";

const DB_URL = process.env.TEST_DATABASE_URL ?? "postgresql://nexus:nexus@localhost:5433/nexus_test";
const SCHEMA = `lb_config_test_${process.pid}`;
const KEY = "test-admin-key";

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`[✓ PASS] ${name}`);
  } catch (err) {
    results.push({ name, ok: false });
    console.log(`[✗ FAIL] ${name}\n   ${err.stack?.split("\n").slice(0, 3).join("\n   ")}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function finish() {
  const failed = results.filter((r) => !r.ok);
  console.log("\n=======================================================");
  if (failed.length === 0) console.log(` ALL ${results.length} CONTROL PLANE TESTS PASSED!`);
  else console.error(` ${failed.length} OF ${results.length} CONTROL PLANE TESTS FAILED!`);
  console.log("=======================================================\n");
  process.exit(failed.length === 0 ? 0 : 1);
}

// ---------------------------------------------------------------- database available?
const admin = new pg.Client({ connectionString: DB_URL, connectionTimeoutMillis: 2000 });
try {
  await admin.connect();
} catch (err) {
  console.log(`[- SKIP] control plane tests: Postgres not reachable at ${DB_URL} (${err.message})`);
  console.log("\n ALL 0 CONTROL PLANE TESTS PASSED! (skipped: no database)\n");
  process.exit(0);
}
await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
const q = async (sql, params) => (await admin.query(sql.replaceAll("S.", `${SCHEMA}.`), params)).rows;

Object.assign(process.env, {
  BACKEND_SERVERS: "server-1:127.0.0.1:18001,server-2:127.0.0.1:18002,server-3:127.0.0.1:18003",
  ALLOWED_BACKEND_HOSTS: "127.0.0.1,localhost",
  ADMIN_API_KEY: KEY,
  REDIS_URL: "",
  RATE_LIMIT_ENABLED: "false",
  LB_DATABASE_URL: DB_URL,
  LB_DATABASE_SCHEMA: SCHEMA,
  LB_DATABASE_CONNECT_TIMEOUT_MS: "3000",
  DASHBOARD_STREAM_INTERVAL_MS: "100"
});

const { createApp } = await import("../load-balancer/src/app.js");
const { controlPlane, ControlPlane } = await import("../load-balancer/src/services/controlPlane.js");
const { serverPool, ServerPool } = await import("../load-balancer/src/core/serverPool.js");
const { routeRuleEngine, RouteRuleEngine } = await import("../load-balancer/src/routing/routeRuleEngine.js");
const { strategyManager, StrategyManager } = await import("../load-balancer/src/strategies/strategyManager.js");
const { config } = await import("../load-balancer/src/config/servers.js");

const server = http.createServer(createApp());
const port = await new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));
const LB = `http://127.0.0.1:${port}/api/dashboard`;
const call = async (method, path, body, { auth = true } = {}) => {
  const res = await fetch(`${LB}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(auth ? { "x-api-key": KEY, "x-admin-actor": "tester" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

const defaultRuleCount = routeRuleEngine.rules.length;

await test("first boot migrates and seeds the default configuration once", async () => {
  const status = await controlPlane.init();
  assert.equal(status.state, "ready");
  assert.equal((await q("SELECT count(*)::int AS n FROM S.servers"))[0].n, 3);
  assert.equal((await q("SELECT count(*)::int AS n FROM S.routing_rules"))[0].n, defaultRuleCount);
  assert.equal((await q("SELECT data FROM S.settings WHERE id = 'algorithm'"))[0].data.algorithm, "round-robin");
  assert.equal((await q("SELECT count(*)::int AS n FROM S.meta WHERE key = 'seeded'"))[0].n, 1);
  assert.deepEqual((await q("SELECT version FROM S.schema_migrations")).map((r) => r.version), [1, 2]);
});

await test("admin changes are written with an audit row before the response", async () => {
  const added = await call("POST", "/servers", { server_id: "server-9", host: "127.0.0.1", port: 18009, weight: 4 });
  assert.equal(added.status, 201);
  // The row exists as soon as the client has the response
  const [row] = await q("SELECT data FROM S.servers WHERE id = 'server-9'");
  assert.deepEqual(row.data, { id: "server-9", name: "server-9", host: "127.0.0.1", port: 18009, weight: 4, enabled: true });

  assert.equal((await call("PUT", "/algorithm", { algorithm: "least-connections" })).status, 200);
  assert.equal((await q("SELECT data FROM S.settings WHERE id = 'algorithm'"))[0].data.algorithm, "least-connections");

  const [audit] = await q("SELECT * FROM S.audit_log ORDER BY id DESC LIMIT 1");
  // API-key callers are recorded as such, with the name they give
  assert.equal(audit.actor, "api-key:tester");
  assert.equal(audit.outcome, "success");
  assert.equal(audit.route, "/api/dashboard/algorithm");
  assert.deepEqual(audit.changes[0].before, { algorithm: "round-robin" });
  assert.deepEqual(audit.changes[0].after, { algorithm: "least-connections" });
});

await test("rules, groups and reorders persist; deletions persist; runtime-only actions change nothing", async () => {
  assert.equal((await call("POST", "/backend-groups", { name: "batch", serverIds: ["server-9"] })).status, 201);
  const created = await call("POST", "/routes", {
    name: "Batch jobs",
    priority: 70,
    type: "path",
    match: { path: "/api/batch", matchType: "prefix" },
    targetGroup: "batch"
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const ruleId = created.body.data.rule.id;
  assert.equal((await q("SELECT data FROM S.routing_rules WHERE id = $1", [ruleId]))[0].data.targetGroup, "batch");

  const ids = routeRuleEngine.getRules().map((r) => r.id).reverse();
  assert.equal((await call("POST", "/routes/reorder", { ruleIds: ids })).status, 200);
  const stored = await q("SELECT id, (data->>'priority')::int AS p FROM S.routing_rules ORDER BY p");
  assert.deepEqual(stored.map((r) => r.id), ids);

  assert.equal((await call("DELETE", "/routes/rule-host-api")).status, 200);
  assert.equal((await q("SELECT count(*)::int AS n FROM S.routing_rules WHERE id = 'rule-host-api'"))[0].n, 0);

  // Draining and circuit resets are runtime state: audited, nothing written to config
  const before = (await q("SELECT count(*)::int AS n FROM S.audit_log"))[0].n;
  assert.equal((await call("POST", "/servers/server-1/drain")).status, 200);
  await sleep(100);
  const [last] = await q("SELECT * FROM S.audit_log ORDER BY id DESC LIMIT 1");
  assert.equal((await q("SELECT count(*)::int AS n FROM S.audit_log"))[0].n, before + 1);
  assert.equal(last.route, "/api/dashboard/servers/:serverId/drain");
  assert.equal(last.target, "server-1");
  assert.deepEqual(last.changes, []);
  await call("POST", "/servers/server-1/undrain");
});

await test("rejected and unauthorised requests are audited and change nothing", async () => {
  const denied = await call("POST", "/servers", { server_id: "x", host: "127.0.0.1", port: 1 }, { auth: false });
  assert.equal(denied.status, 401);
  const invalid = await call("POST", "/servers", { server_id: "bad id!", host: "127.0.0.1", port: 99999 });
  assert.equal(invalid.status, 400);
  await sleep(150);
  const rows = await q("SELECT outcome, actor, status FROM S.audit_log ORDER BY id DESC LIMIT 2");
  assert.deepEqual(rows.map((r) => [r.outcome, r.status]), [["failed", 400], ["denied", 401]]);
  assert.equal(rows[1].actor, "anonymous");
  assert.equal((await q("SELECT count(*)::int AS n FROM S.servers"))[0].n, 4);
});

await test("a restarted instance loads the stored configuration (deleted defaults stay deleted)", async () => {
  const pool = new ServerPool(config.servers);
  const rules = new RouteRuleEngine();
  const strategies = new StrategyManager();
  const fresh = new ControlPlane({ serverPool: pool, ruleEngine: rules, strategyManager: strategies });
  assert.equal((await fresh.init()).state, "ready");
  assert.equal(pool.getServerById("server-9")?.weight, 4);
  assert.equal(strategies.getActiveAlgorithmId(), "least-connections");
  assert.ok(rules.backendGroups.has("batch"));
  assert.equal(rules.getRuleById("rule-host-api"), null);
  assert.deepEqual(rules.getRules().map((r) => r.id), routeRuleEngine.getRules().map((r) => r.id));
  await fresh.close();
});

await test("changes from another replica are applied as a diff, keeping runtime state", async () => {
  const s1 = serverPool.getServerById("server-1");
  s1.activeRequests = 3;
  s1.healthy = false;
  // Another replica changed server-1 and deleted server-9
  await q(`UPDATE S.servers SET data = jsonb_set(data, '{weight}', '7') WHERE id = 'server-1'`);
  await q(`DELETE FROM S.servers WHERE id = 'server-9'`);
  await controlPlane.applyRemote([
    { entity: "server", id: "server-1", op: "upsert" },
    { entity: "server", id: "server-9", op: "delete" }
  ]);
  const after = serverPool.getServerById("server-1");
  assert.equal(after.weight, 7);
  assert.equal(after.activeRequests, 3, "in-flight count kept");
  assert.equal(after.healthy, false, "health kept");
  assert.equal(serverPool.getServerById("server-9"), null);
  s1.activeRequests = 0;
  s1.healthy = true;
});

await test("periodic reconcile applies changes whose notification was lost", async () => {
  await q(`UPDATE S.servers SET data = jsonb_set(data, '{weight}', '9') WHERE id = 'server-1'`);
  assert.equal(await controlPlane.reconcile(), 1);
  assert.equal(serverPool.getServerById("server-1").weight, 9);
  assert.equal(await controlPlane.reconcile(), 0, "nothing left to apply");
});

await test("unauthorised attempts skip the write queue and are sampled", async () => {
  const before = (await q("SELECT count(*)::int AS n FROM S.audit_log WHERE outcome = 'denied'"))[0].n;
  const statuses = await Promise.all(
    Array.from({ length: 25 }, () => call("PUT", "/algorithm", { algorithm: "random" }, { auth: false }).then((r) => r.status))
  );
  assert.ok(statuses.every((s) => s === 401));
  await sleep(300);
  const stored = (await q("SELECT count(*)::int AS n FROM S.audit_log WHERE outcome = 'denied'"))[0].n - before;
  assert.ok(stored >= 1 && stored <= 10, `stored ${stored} denied rows`);
  const [row] = await q("SELECT request FROM S.audit_log WHERE outcome = 'denied' ORDER BY id DESC LIMIT 1");
  assert.equal(row.request, null, "no request body stored for denied attempts");
});

await test("audit log API pages newest first with a cursor and filters", async () => {
  const page1 = await call("GET", "/audit?limit=2");
  assert.equal(page1.status, 200);
  assert.equal(page1.body.data.source, "postgres");
  assert.equal(page1.body.data.items.length, 2);
  const page2 = await call("GET", `/audit?limit=2&before=${page1.body.data.next_cursor}`);
  assert.ok(page2.body.data.items[0].id < page1.body.data.items[1].id);
  const denied = await call("GET", "/audit?outcome=denied");
  assert.ok(denied.body.data.items.length >= 1 && denied.body.data.items.every((i) => i.outcome === "denied"));
  const rules = await call("GET", "/audit?entity=rule");
  assert.ok(rules.body.data.items.every((i) => i.changes.some((c) => c.entity === "rule")));
});

await test("finished load tests are kept and merged into the history", async () => {
  const snap = { testId: "lt-persisted", status: "completed", timestamps: { startedAt: new Date().toISOString() } };
  await controlPlane.saveLoadTest(snap);
  const history = await call("GET", "/load-tests");
  assert.ok(history.body.data.some((t) => t.testId === "lt-persisted"));
});

await test("dashboard stream sends every topic on connect, then only changed topics", async () => {
  const ctrl = new AbortController();
  const res = await fetch(`${LB}/stream`, { signal: ctrl.signal, headers: { "x-api-key": KEY } });
  assert.equal(res.headers.get("content-type"), "text/event-stream; charset=utf-8");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const seen = [];
  let buffer = "";
  let pending = null; // a read that outlives one readFor window must not lose its chunk
  const readFor = async (ms) => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      pending ??= reader.read();
      const chunk = await Promise.race([pending, sleep(until - Date.now()).then(() => null)]);
      if (!chunk) break;
      pending = null;
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value);
      for (const m of buffer.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)) seen.push([m[1], JSON.parse(m[2])]);
      buffer = buffer.slice(buffer.lastIndexOf("\n\n") + 2);
    }
  };
  await readFor(400);
  const initial = new Set(seen.map(([t]) => t));
  for (const topic of ["overview", "servers", "metrics", "requests", "events", "cluster", "rate_limit", "load_test"]) {
    assert.ok(initial.has(topic), `initial snapshot has ${topic}`);
  }
  seen.length = 0;
  await readFor(400);
  assert.deepEqual(seen.map(([t]) => t), [], "idle: nothing re-sent");

  await call("POST", "/servers/server-2/disable");
  await readFor(500);
  const servers = seen.find(([t]) => t === "servers");
  assert.ok(servers, "servers topic pushed after a change");
  assert.equal(servers[1].find((s) => s.server_id === "server-2").enabled, false);
  ctrl.abort();
  await call("POST", "/servers/server-2/enable");
});

await test("database outage: the change is reverted and the client gets 503", async () => {
  await controlPlane.db.end();
  const res = await call("POST", "/servers", { server_id: "server-10", host: "127.0.0.1", port: 18010 });
  assert.equal(res.status, 503);
  assert.equal(res.body.data.code, "PERSISTENCE_UNAVAILABLE");
  assert.equal(serverPool.getServerById("server-10"), null, "in-memory add reverted");
  const res2 = await call("PUT", "/algorithm", { algorithm: "random" });
  assert.equal(res2.status, 503);
  assert.equal(strategyManager.getActiveAlgorithmId(), "least-connections", "algorithm reverted");
  const audit = await call("GET", "/audit?outcome=failed");
  assert.equal(audit.body.data.source, "memory");
  assert.ok(audit.body.data.items.some((a) => a.status === 503 && a.path.endsWith("/servers")));
});

server.close();
await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
await admin.end();
finish();
