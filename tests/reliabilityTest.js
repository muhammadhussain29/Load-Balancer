import assert from "node:assert";
import { CircuitBreaker, CircuitState } from "../load-balancer/src/core/circuitBreaker.js";
import { isRetryableError } from "../load-balancer/src/proxy/proxyHandler.js";
import { ServerPool } from "../load-balancer/src/core/serverPool.js";
import { shutdownManager } from "../load-balancer/src/core/shutdownManager.js";
import { RoundRobinStrategy } from "../load-balancer/src/strategies/roundRobinStrategy.js";
import { WeightedRoundRobinStrategy } from "../load-balancer/src/strategies/weightedRoundRobinStrategy.js";
import { LeastConnectionsStrategy } from "../load-balancer/src/strategies/leastConnectionsStrategy.js";
import { IpHashStrategy } from "../load-balancer/src/strategies/ipHashStrategy.js";
import { ConsistentHashStrategy } from "../load-balancer/src/strategies/consistentHashStrategy.js";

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
console.log("  STEP 3: RELIABILITY & FAULT TOLERANCE UNIT TESTS");
console.log("=======================================================\n");

// 1. Circuit Breaker State Transitions
test("Circuit Breaker: Initial state is CLOSED and allows traffic", () => {
  const cb = new CircuitBreaker({ failureThreshold: 3, openDurationMs: 100 });
  assert.strictEqual(cb.getState(), CircuitState.CLOSED);
  assert.strictEqual(cb.allowRequest(), true);
});

test("Circuit Breaker: CLOSED -> OPEN after consecutive failure threshold", () => {
  const cb = new CircuitBreaker({ failureThreshold: 3, openDurationMs: 100 });

  cb.recordFailure();
  cb.recordFailure();
  assert.strictEqual(cb.getState(), CircuitState.CLOSED);
  assert.strictEqual(cb.consecutiveFailures, 2);

  cb.recordFailure(); // Reaches threshold 3
  assert.strictEqual(cb.getState(), CircuitState.OPEN);
  assert.strictEqual(cb.allowRequest(), false, "OPEN circuit must fast-fail and disallow requests");
});

test("Circuit Breaker: OPEN -> HALF_OPEN after cool-down, recovers on consecutive successes", async () => {
  const cb = new CircuitBreaker({
    failureThreshold: 2,
    openDurationMs: 50,
    halfOpenProbeLimit: 1,
    recoverySuccessThreshold: 2
  });

  cb.recordFailure();
  cb.recordFailure();
  assert.strictEqual(cb.getState(), CircuitState.OPEN);

  // Wait for openDurationMs (50ms)
  await new Promise((r) => setTimeout(r, 60));

  // First request after cool-down should enter HALF_OPEN
  assert.strictEqual(cb.allowRequest(), true);
  assert.strictEqual(cb.getState(), CircuitState.HALF_OPEN);

  // Probe 1 succeeds
  cb.recordSuccess();
  assert.strictEqual(cb.getState(), CircuitState.HALF_OPEN);

  // Probe 2 succeeds -> meets recoverySuccessThreshold (2) -> CLOSED
  assert.strictEqual(cb.allowRequest(), true);
  cb.recordSuccess();
  assert.strictEqual(cb.getState(), CircuitState.CLOSED);
  assert.strictEqual(cb.allowRequest(), true);
});

test("Circuit Breaker: HALF_OPEN probe failure immediately re-trips to OPEN", async () => {
  const cb = new CircuitBreaker({
    failureThreshold: 2,
    openDurationMs: 50,
    halfOpenProbeLimit: 1,
    recoverySuccessThreshold: 2
  });

  cb.trip();
  assert.strictEqual(cb.getState(), CircuitState.OPEN);

  await new Promise((r) => setTimeout(r, 60));

  // Probe allowed in HALF_OPEN
  assert.strictEqual(cb.allowRequest(), true);
  assert.strictEqual(cb.getState(), CircuitState.HALF_OPEN);

  // Probe fails -> must re-trip to OPEN immediately
  cb.recordFailure();
  assert.strictEqual(cb.getState(), CircuitState.OPEN);
  assert.strictEqual(cb.allowRequest(), false);
});

// 2. Safe Retry Policy (isRetryableError)
test("Safe Retry Policy: Never retry after response headers are sent", () => {
  const retryable = isRetryableError({
    err: new Error("ECONNRESET"),
    method: "GET",
    connected: true,
    headersSent: true // Headers already streamed to client!
  });
  assert.strictEqual(retryable, false, "Must NEVER retry when headersSent is true");
});

test("Safe Retry Policy: Pre-connect failures (!connected) are safe for all methods", () => {
  // Pre-connect failure on GET
  assert.strictEqual(
    isRetryableError({
      err: new Error("ECONNREFUSED"),
      method: "GET",
      connected: false,
      headersSent: false
    }),
    true
  );

  // Pre-connect failure on POST (request was never delivered upstream)
  assert.strictEqual(
    isRetryableError({
      err: new Error("ECONNREFUSED"),
      method: "POST",
      connected: false,
      headersSent: false
    }),
    true,
    "Pre-connect failure on POST is safe because upstream never received payload"
  );
});

test("Safe Retry Policy: In-flight transmission failure is safe for idempotent methods, unsafe for POST", () => {
  // GET in-flight failure: idempotent -> safe
  assert.strictEqual(
    isRetryableError({
      err: new Error("ECONNRESET"),
      method: "GET",
      connected: true,
      headersSent: false
    }),
    true
  );

  // PUT in-flight failure: idempotent -> safe
  assert.strictEqual(
    isRetryableError({
      err: new Error("ECONNRESET"),
      method: "PUT",
      connected: true,
      headersSent: false
    }),
    true
  );

  // DELETE in-flight failure: idempotent -> safe
  assert.strictEqual(
    isRetryableError({
      err: new Error("ECONNRESET"),
      method: "DELETE",
      connected: true,
      headersSent: false
    }),
    true
  );

  // POST in-flight failure: non-idempotent -> UNSAFE (may cause duplicate mutations)
  assert.strictEqual(
    isRetryableError({
      err: new Error("ECONNRESET"),
      method: "POST",
      connected: true,
      headersSent: false
    }),
    false,
    "In-flight failure on POST must NOT be automatically retried after uncertain execution"
  );

  // PATCH in-flight failure: non-idempotent -> UNSAFE
  assert.strictEqual(
    isRetryableError({
      err: new Error("ETIMEDOUT"),
      method: "PATCH",
      connected: true,
      headersSent: false
    }),
    false
  );
});

// 3. Server Draining & Active Requests
test("Server Draining: Draining server is excluded from receiving new requests", () => {
  const pool = new ServerPool([
    { id: "s1", host: "127.0.0.1", port: 8001 },
    { id: "s2", host: "127.0.0.1", port: 8002 }
  ]);

  assert.strictEqual(pool.getEligibleServers().length, 2);

  // Drain s1
  pool.drainServer("s1");
  const s1 = pool.getServerById("s1");
  assert.strictEqual(s1.draining, true);
  assert.ok(s1.drainingStartedAt !== null);

  // Eligible pool now only contains s2
  const eligible = pool.getEligibleServers();
  assert.strictEqual(eligible.length, 1);
  assert.strictEqual(eligible[0].server_id, "s2");

  // In-flight request on s1 can complete
  pool.incrementActiveRequests("s1");
  assert.strictEqual(s1.activeRequests, 1);
  pool.decrementActiveRequests("s1");
  assert.strictEqual(s1.activeRequests, 0);

  // Undrain s1 restores it to rotation
  pool.undrainServer("s1");
  assert.strictEqual(s1.draining, false);
  assert.strictEqual(pool.getEligibleServers().length, 2);
});

test("Server Draining: Removal with drainFirst waits for active requests to reach 0", () => {
  const pool = new ServerPool([
    { id: "s1", host: "127.0.0.1", port: 8001 },
    { id: "s2", host: "127.0.0.1", port: 8002 }
  ]);

  pool.incrementActiveRequests("s1"); // active = 1
  pool.incrementActiveRequests("s1"); // active = 2

  // Immediate remove throws ACTIVE_REQUESTS
  assert.throws(() => pool.removeServer("s1"), /ACTIVE_REQUESTS/);

  // Remove with drainFirst marks server draining and pendingRemoval
  const res = pool.removeServer("s1", { drainFirst: true });
  assert.strictEqual(res.draining, true);
  assert.strictEqual(res.pendingRemoval, true);
  assert.strictEqual(pool.getAllServers().length, 2); // Still in pool while active > 0

  // First request finishes
  pool.decrementActiveRequests("s1");
  assert.strictEqual(pool.getAllServers().length, 2); // 1 request still active

  // Second request finishes -> active reaches 0 -> automatically removed
  pool.decrementActiveRequests("s1");
  assert.strictEqual(pool.getAllServers().length, 1);
  assert.strictEqual(pool.getServerById("s1"), null, "Server must be removed once active reaches 0");
});

// 4. Graceful Shutdown Manager
test("Health thresholds: fall/rise counts prevent flapping; first probe decides (B5)", () => {
  const pool = new ServerPool([{ id: "s1", host: "localhost", port: 1 }]);
  const opts = { fall: 3, rise: 2 };
  const healthy = () => pool.getServerById("s1").healthy;

  // First probe decides immediately (a backend that is down at boot leaves rotation at once)
  pool.recordHealthProbe("s1", false, opts);
  assert.strictEqual(healthy(), false);
  // One success is not enough to return; two are
  pool.recordHealthProbe("s1", true, opts);
  assert.strictEqual(healthy(), false);
  pool.recordHealthProbe("s1", true, opts);
  assert.strictEqual(healthy(), true);
  // Two lost probes don't remove a healthy server; a success resets the count
  pool.recordHealthProbe("s1", false, opts);
  pool.recordHealthProbe("s1", false, opts);
  pool.recordHealthProbe("s1", true, opts);
  pool.recordHealthProbe("s1", false, opts);
  pool.recordHealthProbe("s1", false, opts);
  assert.strictEqual(healthy(), true);
  pool.recordHealthProbe("s1", false, opts);
  assert.strictEqual(healthy(), false);
  // A decisive probe (admin toggled simulated failure) applies immediately
  pool.recordHealthProbe("s1", true, { ...opts, decisive: true });
  assert.strictEqual(healthy(), true);
});

test("Graceful Shutdown: Drains in-flight requests cleanly within deadline", async () => {
  shutdownManager.reset();

  shutdownManager.incrementInFlight();
  shutdownManager.incrementInFlight();
  assert.strictEqual(shutdownManager.inFlightRequests, 2);

  const shutdownPromise = shutdownManager.initiateShutdown({
    deadlineMs: 500,
    exitProcess: false
  });

  assert.strictEqual(shutdownManager.isShuttingDown, true);

  // Simulate requests finishing cleanly
  setTimeout(() => shutdownManager.decrementInFlight(), 50);
  setTimeout(() => shutdownManager.decrementInFlight(), 100);

  const result = await shutdownPromise;
  assert.strictEqual(result.clean, true);
  assert.strictEqual(result.lingering, 0);

  shutdownManager.reset();
});

// 5. Algorithm Compatibility: Draining & OPEN circuits excluded across all algorithms
test("Algorithm Compatibility: Draining & OPEN circuit servers are excluded by all strategies", () => {
  const pool = new ServerPool([
    { id: "s1", host: "127.0.0.1", port: 8001 },
    { id: "s2", host: "127.0.0.1", port: 8002 },
    { id: "s3", host: "127.0.0.1", port: 8003 }
  ]);

  // Trip s1 circuit breaker
  pool.getServerById("s1").circuitBreaker.trip();

  // Mark s2 draining
  pool.drainServer("s2");

  // Only s3 should be eligible!
  const eligible = pool.getEligibleServers();
  assert.strictEqual(eligible.length, 1);
  assert.strictEqual(eligible[0].server_id, "s3");

  const strategies = [
    new RoundRobinStrategy(),
    new WeightedRoundRobinStrategy(),
    new LeastConnectionsStrategy(),
    new IpHashStrategy(),
    new ConsistentHashStrategy()
  ];

  for (const strat of strategies) {
    for (let i = 0; i < 5; i++) {
      const selected = strat.selectNextServer(pool, { clientIp: `10.0.0.${i}` });
      assert.strictEqual(
        selected.server_id,
        "s3",
        `${strat.name} must strictly route to s3 (s1 is OPEN, s2 is draining)`
      );
    }
  }
});

// Regression (B1): read-only eligibility checks must never consume HALF_OPEN probe slots
test("Circuit Breaker: Eligibility filtering is side-effect free (no stuck HALF_OPEN)", async () => {
  const pool = new ServerPool([
    { id: "a", host: "localhost", port: 7001 },
    { id: "b", host: "localhost", port: 7002 }
  ]);
  const cb = pool.getServerById("a").circuitBreaker;
  cb.openDurationMs = 30;
  cb.trip();
  await new Promise((r) => setTimeout(r, 50));

  // Simulate dashboard polling / group filtering / retry checks
  for (let i = 0; i < 10; i++) pool.getEligibleServers();

  const ids = pool.getEligibleServers().map((s) => s.server_id);
  assert.ok(ids.includes("a"), "Server 'a' must remain eligible for its recovery probe");

  // A real dispatch acquires the single probe slot...
  assert.strictEqual(cb.allowRequest(), true);
  assert.strictEqual(cb.isAvailable(), false, "Probe slot is now taken");
  // ...and releasing it (client aborted) makes the server probe-able again
  cb.releaseProbe();
  assert.strictEqual(cb.isAvailable(), true);
  // Successful probes close the circuit
  cb.allowRequest();
  cb.recordSuccess();
  cb.allowRequest();
  cb.recordSuccess();
  assert.strictEqual(cb.getState(), CircuitState.CLOSED);
});

await Promise.all(testPromises);

console.log("\n=======================================================");
const failed = results.filter((r) => !r.passed);
if (failed.length === 0) {
  console.log(` ALL ${results.length} RELIABILITY UNIT TESTS PASSED!`);
} else {
  console.error(` ${failed.length} OF ${results.length} TESTS FAILED!`);
  process.exit(1);
}
console.log("=======================================================\n");
