import assert from "node:assert";
import crypto from "node:crypto";
import { RouteRuleEngine } from "../load-balancer/src/routing/routeRuleEngine.js";
import { SessionAffinityManager, sessionAffinityManager } from "../load-balancer/src/routing/sessionAffinity.js";
import { ServerPool } from "../load-balancer/src/core/serverPool.js";

const results = [];
const testPromises = [];

function test(name, fn) {
  try {
    const res = fn();
    if (res && typeof res.then === "function") {
      const p = res
        .then(() => {
          results.push({ name, passed: true });
          console.log(`  PASS: ${name}`);
        })
        .catch((err) => {
          results.push({ name, passed: false, error: err.message });
          console.error(`  FAIL: ${name}`);
          console.error(`        ${err.stack || err.message}`);
        });
      testPromises.push(p);
      return p;
    }
    results.push({ name, passed: true });
    console.log(`  PASS: ${name}`);
  } catch (err) {
    results.push({ name, passed: false, error: err.message });
    console.error(`  FAIL: ${name}`);
    console.error(`        ${err.stack || err.message}`);
  }
}

console.log("\n=======================================================");
console.log("  STEP 4: ADVANCED HTTP ROUTING & SESSION AFFINITY TESTS");
console.log("=======================================================\n");

// ---------------------------------------------------------------------------
// TEST 1: Path-Based Matching (Exact & Safe Prefix)
// ---------------------------------------------------------------------------
test("Path Matching: Exact and safe boundary prefix evaluation", () => {
  const engine = new RouteRuleEngine();

  // Clean slate
  engine.rules = [];
  engine.createRule({
    id: "r-exact",
    name: "Exact User Profile",
    priority: 10,
    type: "path",
    match: { path: "/api/users/profile", matchType: "exact" },
    targetGroup: "users"
  });

  engine.createRule({
    id: "r-prefix",
    name: "Prefix Products API",
    priority: 20,
    type: "path",
    match: { path: "/api/products", matchType: "prefix" },
    targetGroup: "products"
  });

  const ruleExact = engine.getRuleById("r-exact");
  const rulePrefix = engine.getRuleById("r-prefix");

  // Exact match tests
  assert.strictEqual(engine.matchesRule(ruleExact, { url: "/api/users/profile" }), true);
  assert.strictEqual(engine.matchesRule(ruleExact, { url: "/api/users/profile/" }), true);
  assert.strictEqual(engine.matchesRule(ruleExact, { url: "/api/users/profile?tab=info" }), true);
  assert.strictEqual(engine.matchesRule(ruleExact, { url: "/api/users/profile/settings" }), false);
  assert.strictEqual(engine.matchesRule(ruleExact, { url: "/api/users" }), false);

  // Prefix match tests with strict boundary protection
  assert.strictEqual(engine.matchesRule(rulePrefix, { url: "/api/products" }), true);
  assert.strictEqual(engine.matchesRule(rulePrefix, { url: "/api/products/" }), true);
  assert.strictEqual(engine.matchesRule(rulePrefix, { url: "/api/products/123" }), true);
  assert.strictEqual(engine.matchesRule(rulePrefix, { url: "/api/products/categories/books" }), true);
  // Must NOT match accidental sibling prefixes like '/api/products-evil'
  assert.strictEqual(engine.matchesRule(rulePrefix, { url: "/api/products-evil" }), false);
  assert.strictEqual(engine.matchesRule(rulePrefix, { url: "/api/other" }), false);
});

// ---------------------------------------------------------------------------
// TEST 2: Header-Based Matching (Exact, Prefix & Regex)
// ---------------------------------------------------------------------------
test("Header Matching: Case-insensitivity, prefix, and regex support", () => {
  const engine = new RouteRuleEngine();
  engine.rules = [];

  engine.createRule({
    id: "r-hdr-exact",
    name: "Version Header Exact",
    priority: 10,
    type: "header",
    match: { header: "x-api-version", value: "v2", matchType: "exact" },
    targetGroup: "special"
  });

  engine.createRule({
    id: "r-hdr-prefix",
    name: "Mobile Client Prefix",
    priority: 20,
    type: "header",
    match: { header: "x-client", value: "mobile-", matchType: "prefix" },
    targetGroup: "users"
  });

  engine.createRule({
    id: "r-hdr-regex",
    name: "Alpha Beta Channels",
    priority: 30,
    type: "header",
    match: { header: "x-channel", value: "^(alpha|beta)$", matchType: "regex" },
    targetGroup: "products"
  });

  const rExact = engine.getRuleById("r-hdr-exact");
  const rPrefix = engine.getRuleById("r-hdr-prefix");
  const rRegex = engine.getRuleById("r-hdr-regex");

  // Exact header check (case-insensitive header name and value)
  assert.strictEqual(engine.matchesRule(rExact, { headers: { "x-api-version": "v2" } }), true);
  assert.strictEqual(engine.matchesRule(rExact, { headers: { "X-API-VERSION": "V2" } }), true);
  assert.strictEqual(engine.matchesRule(rExact, { headers: { "x-api-version": "v1" } }), false);
  assert.strictEqual(engine.matchesRule(rExact, { headers: {} }), false);

  // Prefix header check
  assert.strictEqual(engine.matchesRule(rPrefix, { headers: { "x-client": "mobile-ios" } }), true);
  assert.strictEqual(engine.matchesRule(rPrefix, { headers: { "x-client": "mobile-android" } }), true);
  assert.strictEqual(engine.matchesRule(rPrefix, { headers: { "x-client": "web-desktop" } }), false);

  // Regex header check
  assert.strictEqual(engine.matchesRule(rRegex, { headers: { "x-channel": "alpha" } }), true);
  assert.strictEqual(engine.matchesRule(rRegex, { headers: { "x-channel": "beta" } }), true);
  assert.strictEqual(engine.matchesRule(rRegex, { headers: { "x-channel": "gamma" } }), false);
  assert.strictEqual(engine.matchesRule(rRegex, { headers: { "x-channel": "alphabet" } }), false);
});

// ---------------------------------------------------------------------------
// TEST 3: Host-Based Matching (Exact & Suffix with Port Stripping)
// ---------------------------------------------------------------------------
test("Host Matching: Host header evaluation with port stripping", () => {
  const engine = new RouteRuleEngine();
  engine.rules = [];

  engine.createRule({
    id: "r-host-exact",
    name: "API Host Exact",
    priority: 10,
    type: "host",
    match: { host: "api.example.com", matchType: "exact" },
    targetGroup: "users"
  });

  engine.createRule({
    id: "r-host-suffix",
    name: "Internal Domain Suffix",
    priority: 20,
    type: "host",
    match: { host: "corp.internal", matchType: "suffix" },
    targetGroup: "special"
  });

  const rExact = engine.getRuleById("r-host-exact");
  const rSuffix = engine.getRuleById("r-host-suffix");

  // Exact host with and without port
  assert.strictEqual(engine.matchesRule(rExact, { headers: { host: "api.example.com" } }), true);
  assert.strictEqual(engine.matchesRule(rExact, { headers: { host: "api.example.com:9000" } }), true);
  assert.strictEqual(engine.matchesRule(rExact, { headers: { host: "API.EXAMPLE.COM:443" } }), true);
  assert.strictEqual(engine.matchesRule(rExact, { headers: { host: "web.example.com" } }), false);

  // Suffix host
  assert.strictEqual(engine.matchesRule(rSuffix, { headers: { host: "corp.internal" } }), true);
  assert.strictEqual(engine.matchesRule(rSuffix, { headers: { host: "app.corp.internal:8080" } }), true);
  assert.strictEqual(engine.matchesRule(rSuffix, { headers: { host: "service.sub.corp.internal" } }), true);
  assert.strictEqual(engine.matchesRule(rSuffix, { headers: { host: "othercorp.internal" } }), false);
});

// ---------------------------------------------------------------------------
// TEST 4: Priority Ordering (Lower Number = Higher Precedence)
// ---------------------------------------------------------------------------
test("Priority Ordering: First matching rule takes precedence", () => {
  const engine = new RouteRuleEngine();
  engine.rules = [];

  // Rule A: Priority 10 -> targets 'users'
  engine.createRule({
    id: "rule-a",
    name: "High Priority Prefix",
    priority: 10,
    type: "path",
    match: { path: "/api", matchType: "prefix" },
    targetGroup: "users"
  });

  // Rule B: Priority 20 -> targets 'products'
  engine.createRule({
    id: "rule-b",
    name: "Lower Priority Prefix",
    priority: 20,
    type: "path",
    match: { path: "/api/products", matchType: "prefix" },
    targetGroup: "products"
  });

  const pool = new ServerPool([
    { id: "server-1", host: "127.0.0.1", port: 8001 },
    { id: "server-2", host: "127.0.0.1", port: 8002 },
    { id: "server-3", host: "127.0.0.1", port: 8003 }
  ]);

  // Request to /api/products matches both rules, but rule-a has priority 10 < 20
  const decision1 = engine.resolveRoute({ url: "/api/products" }, pool);
  assert.strictEqual(decision1.matchedRule.id, "rule-a");
  assert.strictEqual(decision1.targetGroup, "users");

  // Re-order: promote rule-b to priority 5
  engine.updateRule("rule-b", { priority: 5 });

  const decision2 = engine.resolveRoute({ url: "/api/products" }, pool);
  assert.strictEqual(decision2.matchedRule.id, "rule-b");
  assert.strictEqual(decision2.targetGroup, "products");
});

// ---------------------------------------------------------------------------
// TEST 5: Fallback Behavior (No Matching Rule -> 'default' Group)
// ---------------------------------------------------------------------------
test("Fallback: Unmatched requests route to default backend group", () => {
  const engine = new RouteRuleEngine();
  engine.rules = [];

  engine.createRule({
    id: "r-users",
    name: "Users Route",
    priority: 10,
    type: "path",
    match: { path: "/api/users", matchType: "prefix" },
    targetGroup: "users"
  });

  const pool = new ServerPool([
    { id: "server-1", host: "127.0.0.1", port: 8001 },
    { id: "server-2", host: "127.0.0.1", port: 8002 },
    { id: "server-3", host: "127.0.0.1", port: 8003 }
  ]);

  // Request to /public/about does not match /api/users
  const decision = engine.resolveRoute({ url: "/public/about" }, pool);
  assert.strictEqual(decision.matchedRule, null);
  assert.strictEqual(decision.targetGroup, "default");
  assert.ok(decision.backend !== null);
});

// ---------------------------------------------------------------------------
// TEST 6: Session Affinity: Cookie Signing & Persistence
// ---------------------------------------------------------------------------
test("Session Affinity: Cryptographic HMAC signature and persistent routing", () => {
  const affinity = new SessionAffinityManager({ secret: "test-secret-key-12345" });

  const cookieVal = affinity.generateCookieValue("server-2", 3600);
  assert.ok(typeof cookieVal === "string");
  assert.ok(cookieVal.startsWith("server-2."));

  const cookieHeader = `session=abc; LB_AFFINITY=${cookieVal}; other=123`;
  const validation = affinity.validateCookie(cookieHeader, "LB_AFFINITY", 3600);

  assert.strictEqual(validation.valid, true);
  assert.strictEqual(validation.serverId, "server-2");
  assert.ok(validation.timestamp > 0);
});

// ---------------------------------------------------------------------------
// TEST 7: Session Affinity: Tampering and Expiration Detection
// ---------------------------------------------------------------------------
test("Session Affinity: Tampered signatures and expired cookies are rejected", () => {
  const affinity = new SessionAffinityManager({ secret: "test-secret-key-12345" });

  // 1. Generate valid cookie for server-1
  const validCookie = affinity.generateCookieValue("server-1", 3600);
  const parts = validCookie.split(".");

  // 2. Client tampers with the cookie to hijack server-3 without valid HMAC
  const tamperedServer = `server-3.${parts[1]}.${parts[2]}`;
  const validationTampered = affinity.validateCookie(`LB_AFFINITY=${tamperedServer}`, "LB_AFFINITY", 3600);
  assert.strictEqual(validationTampered.valid, false);
  assert.strictEqual(validationTampered.reason, "TAMPERED_SIGNATURE");

  // 3. Client tampers with the signature
  const forgedHmac = crypto.createHmac("sha256", "wrong-secret").update(`server-1.${parts[1]}`).digest("hex");
  const tamperedSig = `server-1.${parts[1]}.${forgedHmac}`;
  const validationForged = affinity.validateCookie(`LB_AFFINITY=${tamperedSig}`, "LB_AFFINITY", 3600);
  assert.strictEqual(validationForged.valid, false);
  assert.strictEqual(validationForged.reason, "TAMPERED_SIGNATURE");

  // 4. Expired cookie (timestamp in past > TTL)
  const pastTimestamp = Date.now() - 5000000;
  const payload = `server-1.${pastTimestamp}`;
  const pastHmac = crypto.createHmac("sha256", "test-secret-key-12345").update(payload).digest("hex");
  const expiredCookie = `${payload}.${pastHmac}`;

  const validationExpired = affinity.validateCookie(`LB_AFFINITY=${expiredCookie}`, "LB_AFFINITY", 3600);
  assert.strictEqual(validationExpired.valid, false);
  assert.strictEqual(validationExpired.reason, "EXPIRED");
});

// ---------------------------------------------------------------------------
// TEST 8: Session Affinity: Fallback on Unhealthy / Disabled Backend
// ---------------------------------------------------------------------------
test("Session Affinity: Gracefully falls back when assigned backend becomes unavailable", () => {
  const engine = new RouteRuleEngine();
  engine.rules = [];

  engine.createRule({
    id: "r-users-affinity",
    name: "Users Affinity Route",
    priority: 10,
    type: "path",
    match: { path: "/api/users", matchType: "prefix" },
    targetGroup: "users", // mapped to ['server-1', 'server-2']
    affinity: {
      enabled: true,
      cookieName: "LB_AFFINITY_USERS",
      ttlSeconds: 3600
    }
  });

  const pool = new ServerPool([
    { id: "server-1", host: "127.0.0.1", port: 8001 },
    { id: "server-2", host: "127.0.0.1", port: 8002 }
  ]);

  // Client holds a valid affinity cookie assigned to server-1
  const cookieVal = sessionAffinityManager.generateCookieValue("server-1", 3600);
  const reqWithAffinity = {
    url: "/api/users/profile",
    headers: {
      cookie: `LB_AFFINITY_USERS=${cookieVal}`
    }
  };

  // Case A: server-1 is healthy -> routes to server-1 (affinity hit)
  const decision1 = engine.resolveRoute(reqWithAffinity, pool);
  assert.strictEqual(decision1.backend.server_id, "server-1");
  assert.strictEqual(decision1.fromAffinity, true);
  assert.strictEqual(decision1.affinityStatus, "hit");

  // Case B: server-1 becomes UNHEALTHY
  pool.setServerHealth("server-1", false);

  // Resolution must gracefully fall back to server-2 and issue a NEW cookie for server-2
  const decision2 = engine.resolveRoute(reqWithAffinity, pool);
  assert.strictEqual(decision2.backend.server_id, "server-2");
  assert.strictEqual(decision2.fromAffinity, false);
  assert.strictEqual(decision2.affinityStatus, "fallback");
  assert.ok(decision2.cookieToSet !== null);
  assert.strictEqual(decision2.cookieToSet.name, "LB_AFFINITY_USERS");
  assert.ok(decision2.cookieToSet.value.startsWith("server-2."));

  // Restore server-1 health, but DISABLE it administratively
  pool.setServerHealth("server-1", true);
  pool.updateServer("server-1", { enabled: false });

  // Disabled server must also trigger fallback
  const decision3 = engine.resolveRoute(reqWithAffinity, pool);
  assert.strictEqual(decision3.backend.server_id, "server-2");
  assert.strictEqual(decision3.affinityStatus, "fallback");
});

// ---------------------------------------------------------------------------
// TEST 9: Validation and Security Guardrails
// ---------------------------------------------------------------------------
test("Validation & Security: Malformed rules and path traversals are rejected", () => {
  const engine = new RouteRuleEngine();

  // 1. Path traversal attempt in routing rule
  assert.throws(
    () =>
      engine.createRule({
        name: "Traversal",
        priority: 10,
        type: "path",
        match: { path: "/api/../secret", matchType: "prefix" },
        targetGroup: "default"
      }),
    /Path traversal sequences/
  );

  // 2. Relative path missing leading slash
  assert.throws(
    () =>
      engine.createRule({
        name: "No slash",
        priority: 10,
        type: "path",
        match: { path: "api/users", matchType: "prefix" },
        targetGroup: "default"
      }),
    /must be a valid path starting with '\/'/
  );

  // 3. Invalid header name containing injection characters
  assert.throws(
    () =>
      engine.createRule({
        name: "Bad Header",
        priority: 10,
        type: "header",
        match: { header: "x-evil\r\nInjected", value: "test", matchType: "exact" },
        targetGroup: "default"
      }),
    /Invalid HTTP header name token/
  );

  // 4. Non-existent target group
  assert.throws(
    () =>
      engine.createRule({
        name: "Unknown Group",
        priority: 10,
        type: "path",
        match: { path: "/api/unknown", matchType: "prefix" },
        targetGroup: "non_existent_group_xyz"
      }),
    /does not exist/
  );

  // 5. Conflict warnings on duplicate priority and duplicate criteria
  const warnings = engine.checkConflicts({
    name: "Dup Priority",
    priority: 10, // rule-users-api uses 10
    type: "path",
    match: { path: "/api/users", matchType: "prefix" },
    targetGroup: "users"
  });

  assert.ok(warnings.length >= 1, "Must generate conflict warning for priority collision");
});

// ---------------------------------------------------------------------------
// TEST 10: Backend Groups CRUD & Protected Group Guards
// ---------------------------------------------------------------------------
test("Backend Groups: Creation, update, and protected deletion rules", () => {
  const engine = new RouteRuleEngine();

  // Cannot delete 'default'
  assert.throws(() => engine.deleteBackendGroup("default"), /Cannot delete the protected 'default'/);

  // Create custom group
  const group = engine.createBackendGroup({
    name: "analytics",
    description: "Analytics ingestion cluster",
    serverIds: ["server-1", "server-3"]
  });
  assert.strictEqual(group.name, "analytics");
  assert.deepStrictEqual(group.serverIds, ["server-1", "server-3"]);

  // Create rule referencing 'analytics'
  engine.createRule({
    name: "Analytics Rule",
    priority: 50,
    type: "path",
    match: { path: "/analytics", matchType: "prefix" },
    targetGroup: "analytics"
  });

  // Cannot delete 'analytics' while referenced by active rule
  assert.throws(
    () => engine.deleteBackendGroup("analytics"),
    /it is referenced by active rule/
  );

  // Delete rule first
  const rule = engine.rules.find((r) => r.targetGroup === "analytics");
  engine.deleteRule(rule.id);

  // Now delete succeeds
  const deleted = engine.deleteBackendGroup("analytics");
  assert.strictEqual(deleted.name, "analytics");
});

// ---------------------------------------------------------------------------
// Canary weights (Phase 4)
// ---------------------------------------------------------------------------
function canaryFixture(weight = 10) {
  const engine = new RouteRuleEngine();
  engine.rules = [];
  const pool = new ServerPool([
    { id: "server-1", host: "127.0.0.1", port: 8001 },
    { id: "server-2", host: "127.0.0.1", port: 8002 },
    { id: "server-3", host: "127.0.0.1", port: 8003 }
  ]);
  engine.updateBackendGroup("default", { serverIds: ["server-1", "server-2"] });
  engine.createRule({
    id: "r-canary",
    name: "Canary",
    priority: 10,
    type: "path",
    match: { path: "/api/catalog", matchType: "prefix" },
    targetGroup: "default",
    canary: { enabled: true, targetGroup: "special", weight }
  });
  return { engine, pool };
}

test("Canary: ~10% of 2000 requests go to the canary group", () => {
  const { engine, pool } = canaryFixture(10);
  let canaryHits = 0;
  for (let i = 0; i < 2000; i++) {
    const d = engine.resolveRoute({ url: "/api/catalog/x", headers: {} }, pool, { clientIp: "10.0.0.1" });
    if (d.canary === "true") {
      canaryHits++;
      assert.strictEqual(d.targetGroup, "special");
      assert.strictEqual(d.backend.server_id, "server-3");
    } else {
      assert.strictEqual(d.canary, "false");
      assert.notStrictEqual(d.backend.server_id, "server-3");
    }
  }
  const pct = (canaryHits / 2000) * 100;
  assert.ok(pct > 7 && pct < 13, `canary share ${pct}%`);
});

test("Canary: weight 0 and disabled canaries never divert; unhealthy canary falls back", () => {
  const { engine, pool } = canaryFixture(0);
  for (let i = 0; i < 200; i++) {
    assert.notStrictEqual(engine.resolveRoute({ url: "/api/catalog" }, pool).backend.server_id, "server-3");
  }
  engine.updateRule("r-canary", { canary: { weight: 100 } });
  assert.strictEqual(engine.resolveRoute({ url: "/api/catalog" }, pool).backend.server_id, "server-3");
  pool.disableServer("server-3");
  const d = engine.resolveRoute({ url: "/api/catalog" }, pool, { canaryRoll: 0 });
  assert.strictEqual(d.canary, "false");
  assert.strictEqual(d.targetGroup, "default");
  pool.enableServer("server-3");
  engine.updateRule("r-canary", { canary: { enabled: false } });
  assert.strictEqual(engine.resolveRoute({ url: "/api/catalog" }, pool).canary, undefined);
});

test("Canary: a valid affinity cookie wins over the canary roll", () => {
  const { engine, pool } = canaryFixture(50);
  engine.updateRule("r-canary", { affinity: { enabled: true, cookieName: "CANARY_AFF" } });
  const first = engine.resolveRoute({ url: "/api/catalog", headers: {} }, pool, { canaryRoll: 0 });
  assert.strictEqual(first.backend.server_id, "server-3");
  const cookie = `CANARY_AFF=${first.cookieToSet.value}`;
  // Roll says "stable", but the client is pinned to the canary server
  const again = engine.resolveRoute({ url: "/api/catalog", headers: { cookie } }, pool, { canaryRoll: 99 });
  assert.strictEqual(again.backend.server_id, "server-3");
  assert.strictEqual(again.canary, "true");
  assert.strictEqual(again.affinityStatus, "hit");
});

test("Canary: validation and update round-trips keep the canary", () => {
  const { engine } = canaryFixture(10);
  assert.throws(() => engine.updateRule("r-canary", { canary: { weight: 150 } }), /between 0 and 100/);
  assert.throws(() => engine.updateRule("r-canary", { canary: { targetGroup: "default" } }), /must differ/);
  assert.throws(() => engine.updateRule("r-canary", { canary: { targetGroup: "nope" } }), /does not exist/);
  // Editing an unrelated field must not wipe the canary
  engine.updateRule("r-canary", { name: "Renamed" });
  assert.deepStrictEqual(engine.getRuleById("r-canary").canary, { enabled: true, targetGroup: "special", weight: 10 });
  // Groups used as a canary target cannot be deleted
  assert.throws(() => engine.deleteBackendGroup("special"), /referenced/);
  // A disabled canary keeps its remembered group without validation and doesn't pin it
  engine.updateRule("r-canary", { canary: { enabled: false } });
  engine.updateRule("r-canary", { targetGroup: "special" });
  assert.strictEqual(engine.getRuleById("r-canary").canary.targetGroup, "special");
  engine.updateRule("r-canary", { targetGroup: "default" });
  engine.deleteBackendGroup("special");
});

await Promise.all(testPromises);

console.log("\n=======================================================");
const failed = results.filter((r) => !r.passed);
if (failed.length === 0) {
  console.log(` ALL ${results.length} ROUTING & AFFINITY UNIT TESTS PASSED!`);
} else {
  console.error(` ${failed.length} OF ${results.length} TESTS FAILED!`);
  process.exit(1);
}
console.log("=======================================================\n");
