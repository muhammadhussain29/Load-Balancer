import assert from "node:assert";
import http from "node:http";
import { LoadTestRun, loadTestEngine } from "../load-balancer/src/services/loadTestEngine.js";

const results = [];
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      results.push({ name, passed: true });
      console.log(`  PASS: ${name}`);
    })
    .catch((err) => {
      results.push({ name, passed: false, error: err.message });
      console.error(`  FAIL: ${name}`);
      console.error(`        ${err.stack}`);
    });
}

console.log("\n=======================================================");
console.log("  STEP 2: LOAD TESTING ENGINE UNIT TEST SUITE");
console.log("=======================================================\n");

// Set up lightweight local mock HTTP server
let mockServer;
let mockPort;
let reqCount = 0;
let simulateDelayMs = 0;
let simulateStatus = 200;

beforeAll: {
  mockServer = http.createServer((req, res) => {
    reqCount++;
    const currentDelay = simulateDelayMs;
    const currentStatus = simulateStatus;

    // Distribute responses among 2 mock backends via x-served-by header
    const backendId = reqCount % 2 === 0 ? "mock-backend-1" : "mock-backend-2";

    const sendResponse = () => {
      if (req.url === "/hang") {
        // Intentionally do not reply to trigger timeout
        return;
      }
      res.writeHead(currentStatus, {
        "Content-Type": "application/json",
        "x-served-by": backendId
      });
      res.end(JSON.stringify({ ok: currentStatus === 200, count: reqCount }));
    };

    if (currentDelay > 0) {
      setTimeout(sendResponse, currentDelay);
    } else {
      sendResponse();
    }
  });

  await new Promise((resolve) => {
    mockServer.listen(0, "127.0.0.1", () => {
      mockPort = mockServer.address().port;
      resolve();
    });
  });
}

// 1. 10 Requests Test
await test("10 Requests Test: Executes and records metrics correctly", async () => {
  const run = new LoadTestRun({
    testId: "test-10",
    totalRequests: 10,
    concurrency: 2,
    targetPort: mockPort,
    targetHost: "127.0.0.1",
    targetPath: "/api/test"
  });

  const snapshot = await run.start();
  assert.strictEqual(snapshot.status, "completed");
  assert.strictEqual(snapshot.metrics.completedRequests, 10);
  assert.strictEqual(snapshot.metrics.successfulRequests, 10);
  assert.strictEqual(snapshot.metrics.failedRequests, 0);
  assert.strictEqual(snapshot.metrics.statusDistribution["200"], 10);
  assert.ok(snapshot.metrics.averageLatencyMs >= 0);
  assert.ok(snapshot.metrics.requestsPerSecond > 0);
  assert.ok(snapshot.metrics.p50LatencyMs >= 0);
  assert.ok(snapshot.metrics.p95LatencyMs >= snapshot.metrics.p50LatencyMs);
  assert.ok(snapshot.metrics.p99LatencyMs >= snapshot.metrics.p95LatencyMs);
});

// 2. 100 Requests Test
await test("100 Requests Test: Concurrent execution & distribution", async () => {
  const run = new LoadTestRun({
    testId: "test-100",
    totalRequests: 100,
    concurrency: 10,
    targetPort: mockPort,
    targetHost: "127.0.0.1",
    targetPath: "/api/test"
  });

  const snapshot = await run.start();
  assert.strictEqual(snapshot.status, "completed");
  assert.strictEqual(snapshot.metrics.completedRequests, 100);
  assert.strictEqual(snapshot.metrics.successfulRequests, 100);
  // Backend distribution populated
  assert.ok(snapshot.metrics.backendDistribution["mock-backend-1"] > 0);
  assert.ok(snapshot.metrics.backendDistribution["mock-backend-2"] > 0);
});

// 3. Input Validation - Invalid Request Counts
await test("Validation: Invalid request counts rejected", () => {
  const r0 = loadTestEngine.validateConfig({ totalRequests: 0 });
  assert.strictEqual(r0.valid, false);

  const rNeg = loadTestEngine.validateConfig({ totalRequests: -10 });
  assert.strictEqual(rNeg.valid, false);

  const rNan = loadTestEngine.validateConfig({ totalRequests: "abc" });
  assert.strictEqual(rNan.valid, false);

  const rExcess = loadTestEngine.validateConfig({ totalRequests: 200000 });
  assert.strictEqual(rExcess.valid, false);
});

// 4. Input Validation - Concurrency Limits
await test("Validation: Concurrency limits & invalid paths rejected", () => {
  const c0 = loadTestEngine.validateConfig({ totalRequests: 10, concurrency: 0 });
  assert.strictEqual(c0.valid, false);

  const cExcess = loadTestEngine.validateConfig({ totalRequests: 10, concurrency: 1000 });
  assert.strictEqual(cExcess.valid, false);

  const badMethod = loadTestEngine.validateConfig({ totalRequests: 10, method: "FOOBAR" });
  assert.strictEqual(badMethod.valid, false);

  const noSlash = loadTestEngine.validateConfig({ totalRequests: 10, targetPath: "api/test" });
  assert.strictEqual(noSlash.valid, false);

  const internalPath = loadTestEngine.validateConfig({ totalRequests: 10, targetPath: "/_simulation" });
  assert.strictEqual(internalPath.valid, false);
});

// 5. Stop Behavior & Test Cancellation
await test("Stop Behavior: Halts immediately with remaining requests", async () => {
  simulateDelayMs = 40; // Add delay so test takes time
  const run = new LoadTestRun({
    testId: "test-stop",
    totalRequests: 500,
    concurrency: 5,
    targetPort: mockPort,
    targetHost: "127.0.0.1",
    targetPath: "/api/test"
  });

  const startPromise = run.start();
  // Wait 60ms then issue stop
  await new Promise((r) => setTimeout(r, 60));
  run.stop("USER_STOPPED");

  const snapshot = await startPromise;
  simulateDelayMs = 0; // reset delay

  assert.strictEqual(snapshot.status, "stopped");
  assert.strictEqual(snapshot.stopReason, "USER_STOPPED");
  assert.ok(snapshot.progress.completedRequests < 500, "Should have stopped before 500 requests");
  assert.ok(snapshot.progress.remainingRequests > 0, "Should have remaining requests");
});

// 6. Timeout Behavior
await test("Timeout Behavior: Accurately flags timeout and error counts", async () => {
  const run = new LoadTestRun({
    testId: "test-timeout",
    totalRequests: 2,
    concurrency: 2,
    targetPort: mockPort,
    targetHost: "127.0.0.1",
    targetPath: "/hang",
    timeoutMs: 80
  });

  const snapshot = await run.start();
  assert.strictEqual(snapshot.status, "completed");
  assert.strictEqual(snapshot.metrics.failedRequests, 2);
  assert.strictEqual(snapshot.metrics.timeoutCount, 2);
  assert.strictEqual(snapshot.metrics.errorBreakdown["TIMEOUT"], 2);
});

// 7. Backend Failure Handling (500s captured without engine crash)
await test("Backend Failure: Server errors recorded in status distribution", async () => {
  simulateStatus = 500;
  const run = new LoadTestRun({
    testId: "test-fail",
    totalRequests: 10,
    concurrency: 2,
    targetPort: mockPort,
    targetHost: "127.0.0.1",
    targetPath: "/api/test"
  });

  const snapshot = await run.start();
  simulateStatus = 200; // reset status

  assert.strictEqual(snapshot.status, "completed");
  assert.strictEqual(snapshot.metrics.completedRequests, 10);
  assert.strictEqual(snapshot.metrics.successfulRequests, 0);
  assert.strictEqual(snapshot.metrics.failedRequests, 10);
  assert.strictEqual(snapshot.metrics.statusDistribution["500"], 10);
});

// 8. Multiple Test Protection (Single-Active-Test Lock)
await test("Protection: Prevents overlapping concurrent tests", async () => {
  simulateDelayMs = 50;
  // Start test A
  const runA = loadTestEngine.startTest({
    totalRequests: 100,
    concurrency: 2,
    targetPort: mockPort,
    targetHost: "127.0.0.1"
  });

  // Attempt to start test B while A is running
  let conflictCaught = false;
  try {
    loadTestEngine.startTest({ totalRequests: 50 });
  } catch (err) {
    if (err.code === "TEST_ALREADY_RUNNING") {
      conflictCaught = true;
    }
  }

  // Stop test A
  loadTestEngine.stopTest(runA.testId);
  simulateDelayMs = 0;

  assert.strictEqual(conflictCaught, true, "Must throw TEST_ALREADY_RUNNING error");
});

// 9. Memory Bounds & Histogram Verification
await test("Memory Bounds: Fixed 40KB histogram handles high volume accurately", () => {
  const run = new LoadTestRun({
    testId: "test-mem",
    totalRequests: 1000,
    concurrency: 10
  });

  // Verify memory footprint of histogram
  assert.strictEqual(run.latencyHistogram.byteLength, 10001 * 4, "Histogram is exactly ~40KB");

  // Populate synthetic distribution (1000 requests with known distribution):
  // 500 requests at 10ms (p50)
  // 450 requests at 50ms (p95)
  // 50 requests at 100ms (p99)
  for (let i = 0; i < 500; i++) run._recordResult({ requestIndex: i, durationMs: 10, statusCode: 200 });
  for (let i = 500; i < 950; i++) run._recordResult({ requestIndex: i, durationMs: 50, statusCode: 200 });
  for (let i = 950; i < 1000; i++) run._recordResult({ requestIndex: i, durationMs: 100, statusCode: 200 });

  const snapshot = run.getSnapshot();
  assert.strictEqual(snapshot.metrics.p50LatencyMs, 10);
  assert.strictEqual(snapshot.metrics.p95LatencyMs, 50);
  assert.strictEqual(snapshot.metrics.p99LatencyMs, 100);
  assert.strictEqual(snapshot.metrics.minLatencyMs, 10);
  assert.strictEqual(snapshot.metrics.maxLatencyMs, 100);
});

// Teardown mock server
mockServer.close();

console.log("\n=======================================================");
const failed = results.filter((r) => !r.passed);
if (failed.length === 0) {
  console.log(` ALL ${results.length} LOAD TEST ENGINE UNIT TESTS PASSED!`);
} else {
  console.error(` ${failed.length} OF ${results.length} TESTS FAILED!`);
  process.exit(1);
}
console.log("=======================================================\n");
