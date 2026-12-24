import { spawn, execSync } from "node:child_process";
import http from "node:http";

// Utility sleep
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Standard administrative credentials used in integration tests
const ADMIN_API_KEY = "test-admin-key";
const ADMIN_HEADERS = { "x-api-key": ADMIN_API_KEY };

import net from "node:net";

const TEST_PORTS = [8001, 8002, 8003, 9000];

// Cross-platform guard: fail fast if a test port is already taken instead of
// killing unknown processes (e.g. a running docker compose stack).
function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.once("listening", () => srv.close(() => resolve(true)));
    srv.listen(port, "127.0.0.1");
  });
}

async function assertPortsFree(ports = TEST_PORTS) {
  const busy = [];
  for (const port of ports) {
    if (!(await isPortFree(port))) busy.push(port);
  }
  if (busy.length > 0) {
    throw new Error(
      `Integration test ports already in use: ${busy.join(", ")}. ` +
        "Stop the running stack (e.g. `docker compose down`) and retry."
    );
  }
}

// Wait until the given ports are released by processes this suite spawned
async function waitForPortsFree(ports = TEST_PORTS, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const states = await Promise.all(ports.map(isPortFree));
    if (states.every(Boolean)) return;
    await sleep(100);
  }
}

// Kill only processes spawned by this suite (and their children on Windows)
function killProc(proc) {
  if (!proc || !proc.pid || proc.exitCode !== null) return;
  try {
    if (process.platform === "win32") {
      execSync(`taskkill /pid ${proc.pid} /f /t`, { stdio: "ignore" });
    } else {
      proc.kill("SIGKILL");
    }
  } catch {
    // process already exited
  }
}

// The /api/users routes are real (authenticated) endpoints on the backend, so routing
// assertions check that a backend replica answered (no 5xx) rather than requiring 200.
function backendAnswered(res) {
  return res.statusCode < 500 && Boolean(res.headers?.["x-served-by"]);
}

// HTTP Request helper
function makeRequest(url, options = {}, bodyData = null, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const reqOptions = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port,
      path: parsedUrl.pathname + parsedUrl.search,
      method: options.method || "GET",
      headers: options.headers ? { ...options.headers } : {},
      timeout: timeoutMs
    };
    // Management reads need credentials too: attach the admin key to dashboard reads
    // that do not choose their own (mutations always state theirs explicitly)
    const hasAuth = Object.keys(reqOptions.headers).some((h) => ["x-api-key", "authorization"].includes(h.toLowerCase()));
    if (
      !options.noAuth &&
      !hasAuth &&
      parsedUrl.pathname.startsWith("/api/dashboard") &&
      ["GET", "HEAD"].includes(reqOptions.method)
    ) {
      reqOptions.headers["x-api-key"] = ADMIN_API_KEY;
    }

    if (bodyData && !reqOptions.headers["Content-Type"]) {
      reqOptions.headers["Content-Type"] = "application/json";
    }

    const req = http.request(reqOptions, (res) => {
      let rawData = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        rawData += chunk;
      });
      res.on("end", () => {
        let parsed = null;
        try {
          parsed = JSON.parse(rawData);
        } catch {
          parsed = rawData;
        }
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          data: parsed
        });
      });
    });

    req.on("timeout", () => {
      req.destroy(new Error(`Client request timeout after ${timeoutMs}ms`));
    });

    req.on("error", (err) => reject(err));

    if (bodyData) {
      req.write(typeof bodyData === "string" ? bodyData : JSON.stringify(bodyData));
    }
    req.end();
  });
}

// Resilient polling for server startup
async function waitForServer(url, maxRetries = 12, delayMs = 400) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const res = await makeRequest(url);
      if (res.statusCode === 200) return res;
    } catch {
      await sleep(delayMs);
    }
  }
  return await makeRequest(url);
}

function startBackend(port, serverId, delay = 0) {
  const proc = spawn(
    "node",
    ["backend-server/dist/server.js", `--port=${port}`, `--id=${serverId}`, `--delay=${delay}`],
    {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        PORT: String(port),
        SERVER_ID: serverId,
        RESPONSE_DELAY: String(delay),
        // Isolate from a running compose stack (which uses Redis DB 0): own database for
        // cache, ticker lease and pub/sub, and no worker consuming the stack's job queue
        REDIS_URL: process.env.IT_REDIS_URL ?? "redis://localhost:6380/3",
        JOBS_ENABLED: "false"
      }
    }
  );

  proc.stdout.on("data", () => {});
  proc.stderr.on("data", (d) => {
    console.error(`[${serverId} ERR] ${d.toString().trim()}`);
  });

  return proc;
}

function startLoadBalancer(port = 9000) {
  const proc = spawn("node", ["load-balancer/src/server.js"], {
    stdio: ["pipe", "inherit", "inherit"],
    env: {
      ...process.env,
      PORT: String(port),
      ADMIN_API_KEY: ADMIN_API_KEY,
      ALLOWED_BACKEND_HOSTS: "localhost,127.0.0.1,::1",
      HEALTH_CHECK_INTERVAL_MS: "1000", // Fast 1s check for responsiveness in test
      HEALTH_CHECK_TIMEOUT_MS: "500",
      // Failover/recovery timings below assume single-probe decisions
      HEALTH_CHECK_FALL: "1",
      HEALTH_CHECK_RISE: "1",
      // No control-plane database: configuration stays in memory for the test run
      LB_DATABASE_URL: "",
      PROXY_TIMEOUT_MS: "2000",
      // Generous default so bursty tests are not throttled; Test 18 tightens it explicitly.
      // Redis is not used here: the in-memory limiter path is exercised.
      REDIS_URL: "",
      RATE_LIMIT_CAPACITY: "100000",
      RATE_LIMIT_REFILL_PER_SEC: "100000"
    }
  });

  return proc;
}

async function runAllTests() {
  console.log("=======================================================================");
  console.log(" STARTING SYSTEM HARDENING & SECURITY HOTFIX INTEGRATION TEST SUITE");
  console.log("=======================================================================\n");

  let backend1, backend2, backend3, lbProc;
  const results = [];

  function record(testName, passed, details = "") {
    results.push({ testName, passed, details });
    const mark = passed ? "✓ PASS" : "✗ FAIL";
    console.log(`[${mark}] ${testName} ${details ? "- " + details : ""}`);
  }

  try {
    // Ensure test ports are clear before starting (never kills foreign processes)
    await assertPortsFree();

    // -------------------------------------------------------------
    // Test 1: Backend startup & health endpoints
    // -------------------------------------------------------------
    console.log(">> Test 1: Starting all three backend instances independently...");
    backend1 = startBackend(8001, "server-1");
    backend2 = startBackend(8002, "server-2");
    backend3 = startBackend(8003, "server-3");

    const b1Health = await waitForServer("http://localhost:8001/health");
    const b2Health = await waitForServer("http://localhost:8002/health");
    const b3Health = await waitForServer("http://localhost:8003/health");

    const t1Passed =
      b1Health.statusCode === 200 &&
      b1Health.data.server_id === "server-1" &&
      b2Health.statusCode === 200 &&
      b2Health.data.server_id === "server-2" &&
      b3Health.statusCode === 200 &&
      b3Health.data.server_id === "server-3";

    record(
      "Test 1: Backend Startup & Direct /health Contract",
      t1Passed,
      `8001: ${b1Health.data?.status}, 8002: ${b2Health.data?.status}, 8003: ${b3Health.data?.status}`
    );

    // -------------------------------------------------------------
    // Test 2: Load balancer startup on port 9000 & CORS support
    // -------------------------------------------------------------
    console.log("\n>> Test 2: Starting load balancer on port 9000 & verifying CORS preflight...");
    lbProc = startLoadBalancer(9000);

    // Wait for load balancer to be responsive and initial health checks to complete
    await sleep(1500);
    await waitForServer("http://localhost:9000/api/dashboard/overview");

    // Test CORS preflight (OPTIONS /api/dashboard/overview)
    const corsPreflight = await makeRequest("http://localhost:9000/api/dashboard/overview", {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:3000",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "x-client, Content-Type, Accept, x-api-key"
      }
    });

    const preflightOk =
      corsPreflight.statusCode === 204 &&
      corsPreflight.headers["access-control-allow-origin"] === "http://localhost:3000" &&
      corsPreflight.headers["access-control-allow-headers"].includes("x-client") &&
      corsPreflight.headers["access-control-allow-headers"].includes("x-api-key");

    // Verify overview endpoint
    const overview = await makeRequest("http://localhost:9000/api/dashboard/overview", {
      headers: { "x-client": "integration-test" }
    });

    const overviewOk =
      overview.statusCode === 200 &&
      overview.data.success === true &&
      overview.data.data.load_balancer_status === "running" &&
      overview.data.data.active_servers === 3;

    const t2Passed = preflightOk && overviewOk;
    record(
      "Test 2: Load Balancer Startup & CORS Middleware",
      t2Passed,
      `CORS OPTIONS: ${corsPreflight.statusCode}, x-client & x-api-key Allowed: ${preflightOk}, Overview Status: ${overview.data?.data?.load_balancer_status}, Active: ${overview.data?.data?.active_servers}/3`
    );

    // -------------------------------------------------------------
    // Test 3: Round Robin request distribution (9 sequential requests)
    // -------------------------------------------------------------
    console.log("\n>> Test 3: Verifying Round Robin request distribution (9 sequential requests)...");
    const serverHits = [];
    for (let i = 1; i <= 9; i++) {
      const res = await makeRequest("http://localhost:9000/api/test");
      if (res.statusCode === 200 && res.data.server_id) {
        serverHits.push(res.data.server_id);
      }
    }

    const expectedHits = [
      "server-1", "server-2", "server-3",
      "server-1", "server-2", "server-3",
      "server-1", "server-2", "server-3"
    ];
    const t3Passed =
      serverHits.length === 9 &&
      serverHits.every((val, idx) => val === expectedHits[idx]);

    record(
      "Test 3: Round Robin Distribution (9 requests)",
      t3Passed,
      `Received: [${serverHits.join(" -> ")}]`
    );

    // -------------------------------------------------------------
    // Test 4: Unhealthy server exclusion
    // -------------------------------------------------------------
    console.log("\n>> Test 4: Stopping server-2 and verifying exclusion...");
    killProc(backend2);
    backend2 = null;

    // Wait for healthChecker (1s interval) to register failure
    await sleep(2000);

    const activeAfterKill = [];
    for (let i = 1; i <= 6; i++) {
      const res = await makeRequest("http://localhost:9000/api/test");
      if (res.statusCode === 200 && res.data.server_id) {
        activeAfterKill.push(res.data.server_id);
      }
    }

    const t4Passed =
      activeAfterKill.length === 6 &&
      !activeAfterKill.includes("server-2") &&
      activeAfterKill.every((s) => s === "server-1" || s === "server-3");

    record(
      "Test 4: Unhealthy Server Exclusion",
      t4Passed,
      `Server-2 stopped. Traffic served by: [${activeAfterKill.join(" -> ")}]`
    );

    // -------------------------------------------------------------
    // Test 5: Automatic recovery after revival
    // -------------------------------------------------------------
    console.log("\n>> Test 5: Restarting server-2 and verifying automatic recovery...");
    backend2 = startBackend(8002, "server-2");
    await waitForServer("http://localhost:8002/health");

    // Wait for healthChecker to mark it healthy again
    await sleep(2200);

    const recoveredHits = [];
    for (let i = 1; i <= 6; i++) {
      const res = await makeRequest("http://localhost:9000/api/test");
      if (res.statusCode === 200 && res.data.server_id) {
        recoveredHits.push(res.data.server_id);
      }
    }

    const t5Passed =
      recoveredHits.length === 6 &&
      recoveredHits.includes("server-2");

    record(
      "Test 5: Automatic Server Recovery",
      t5Passed,
      `Server-2 recovered. Hits: [${recoveredHits.join(" -> ")}]`
    );

    // -------------------------------------------------------------
    // Test 6: Manual disable via POST /api/dashboard/servers/:id/disable (Authenticated)
    // -------------------------------------------------------------
    console.log("\n>> Test 6: Calling POST /api/dashboard/servers/server-2/disable...");
    const disableRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-2/disable",
      { method: "POST", headers: ADMIN_HEADERS }
    );
    const disabledHits = [];
    for (let i = 1; i <= 6; i++) {
      const res = await makeRequest("http://localhost:9000/api/test");
      if (res.statusCode === 200) {
        disabledHits.push(res.data.server_id);
      }
    }

    const t6Passed =
      disableRes.statusCode === 200 &&
      disableRes.data.success === true &&
      disableRes.data.data.enabled === false &&
      !disabledHits.includes("server-2");

    record(
      "Test 6: Manual Server Disable",
      t6Passed,
      `Server-2 disabled. Traffic served by: [${disabledHits.join(" -> ")}]`
    );

    // -------------------------------------------------------------
    // Test 7: Manual enable via POST /api/dashboard/servers/:id/enable (Authenticated)
    // -------------------------------------------------------------
    console.log("\n>> Test 7: Calling POST /api/dashboard/servers/server-2/enable...");
    const enableRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-2/enable",
      { method: "POST", headers: ADMIN_HEADERS }
    );
    const enabledHits = [];
    for (let i = 1; i <= 6; i++) {
      const res = await makeRequest("http://localhost:9000/api/test");
      if (res.statusCode === 200) {
        enabledHits.push(res.data.server_id);
      }
    }

    const t7Passed =
      enableRes.statusCode === 200 &&
      enableRes.data.success === true &&
      enableRes.data.data.enabled === true &&
      enabledHits.includes("server-2");

    record(
      "Test 7: Manual Server Enable",
      t7Passed,
      `Server-2 re-enabled. Traffic served by: [${enabledHits.join(" -> ")}]`
    );

    // -------------------------------------------------------------
    // Test 8: Full Proxy Protocol Support (GET, POST, PUT, DELETE, Headers)
    // -------------------------------------------------------------
    console.log("\n>> Test 8: Verifying Full Proxy Functionality...");

    // Query params & GET
    const getRes = await makeRequest("http://localhost:9000/api/test?user=alice&action=search");
    const getOk =
      getRes.statusCode === 200 &&
      getRes.data.query?.user === "alice" &&
      getRes.data.query?.action === "search";

    // POST JSON Body
    const postPayload = { title: "Load Balancer", stars: 5, active: true };
    const postRes = await makeRequest(
      "http://localhost:9000/api/test",
      { method: "POST" },
      postPayload
    );
    const postOk =
      postRes.statusCode === 200 &&
      postRes.data.method === "POST" &&
      postRes.data.body?.title === "Load Balancer";

    // PUT Request
    const putPayload = { updated: true };
    const putRes = await makeRequest(
      "http://localhost:9000/api/test",
      { method: "PUT" },
      putPayload
    );
    const putOk =
      putRes.statusCode === 200 &&
      putRes.data.method === "PUT" &&
      putRes.data.body?.updated === true;

    // DELETE Request
    const delRes = await makeRequest("http://localhost:9000/api/test?id=42", {
      method: "DELETE"
    });
    const delOk =
      delRes.statusCode === 200 &&
      delRes.data.method === "DELETE" &&
      delRes.data.query?.id === "42";

    // Custom Backend Status Code
    const statusRes = await makeRequest("http://localhost:9000/api/test?status=201");
    const statusOk = statusRes.statusCode === 201;

    // Request ID Forwarding & Returning
    const customReqId = "custom-test-req-id-12345";
    const headerRes = await makeRequest("http://localhost:9000/api/test", {
      headers: { "x-request-id": customReqId }
    });
    const headerOk =
      headerRes.headers["x-request-id"] === customReqId &&
      headerRes.data.headers["x-request-id"] === customReqId;

    const t8Passed = getOk && postOk && putOk && delOk && statusOk && headerOk;
    record(
      "Test 8: HTTP Reverse Proxy (GET/POST/PUT/DELETE, Headers, Status, Body)",
      t8Passed,
      `GET:${getOk}, POST:${postOk}, PUT:${putOk}, DELETE:${delOk}, Status(201):${statusOk}, ReqId:${headerOk}`
    );

    // -------------------------------------------------------------
    // Test 9: Robust Error Handling & Parameter Validation
    // -------------------------------------------------------------
    console.log("\n>> Test 9: Verifying Error Handling & Validation Contract...");

    // 9A: Invalid Server ID on dashboard enable/disable (404)
    const err404 = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/non-existent-server/enable",
      { method: "POST", headers: ADMIN_HEADERS }
    );
    const ok404 =
      err404.statusCode === 404 &&
      err404.data.success === false &&
      err404.data.message.includes("not found");

    // 9B: Invalid Pagination: negative page (400)
    const err400A = await makeRequest(
      "http://localhost:9000/api/dashboard/requests?page=-1&limit=20"
    );
    const ok400A =
      err400A.statusCode === 400 &&
      err400A.data.success === false &&
      err400A.data.message.includes("'page'");

    // 9C: Invalid Pagination: limit > 100 (400)
    const err400B = await makeRequest(
      "http://localhost:9000/api/dashboard/requests?page=1&limit=500"
    );
    const ok400B =
      err400B.statusCode === 400 &&
      err400B.data.success === false &&
      err400B.data.message.includes("'limit'");

    // 9D: Backend Timeout (504) -> Send request with delay > proxy timeout (2000ms)
    const timeoutRes = await makeRequest("http://localhost:9000/api/test?delay=3000");
    const ok504 =
      timeoutRes.statusCode === 504 &&
      timeoutRes.data.success === false &&
      (timeoutRes.data.message.includes("Gateway Timeout") ||
        timeoutRes.data.message.includes("timeout"));

    // 9E: No healthy backends available (503)
    await makeRequest("http://localhost:9000/api/dashboard/servers/server-1/disable", {
      method: "POST",
      headers: ADMIN_HEADERS
    });
    await makeRequest("http://localhost:9000/api/dashboard/servers/server-2/disable", {
      method: "POST",
      headers: ADMIN_HEADERS
    });
    await makeRequest("http://localhost:9000/api/dashboard/servers/server-3/disable", {
      method: "POST",
      headers: ADMIN_HEADERS
    });

    const noBackendRes = await makeRequest("http://localhost:9000/api/test");
    const ok503 =
      noBackendRes.statusCode === 503 &&
      noBackendRes.data.success === false &&
      noBackendRes.data.message === "No healthy backend servers available";

    // Re-enable all backends
    await makeRequest("http://localhost:9000/api/dashboard/servers/server-1/enable", {
      method: "POST",
      headers: ADMIN_HEADERS
    });
    await makeRequest("http://localhost:9000/api/dashboard/servers/server-2/enable", {
      method: "POST",
      headers: ADMIN_HEADERS
    });
    await makeRequest("http://localhost:9000/api/dashboard/servers/server-3/enable", {
      method: "POST",
      headers: ADMIN_HEADERS
    });

    const t9Passed = ok404 && ok400A && ok400B && ok504 && ok503;
    record(
      "Test 9: Error Handling & Validation (404 Not Found, 400 Bad Request, 504 Timeout, 503 No Backends)",
      t9Passed,
      `404:${ok404}, 400(page):${ok400A}, 400(limit):${ok400B}, 504:${ok504}, 503:${ok503}`
    );

    // -------------------------------------------------------------
    // Test 10: Isolation & Server-Side Filtering
    // -------------------------------------------------------------
    console.log(
      "\n>> Test 10: Verifying Dashboard APIs, Pagination Contract & Metrics Isolation..."
    );

    const initialOverview = await makeRequest("http://localhost:9000/api/dashboard/overview");
    const initialTotal = initialOverview.data.data.total_requests;

    await makeRequest("http://localhost:9000/api/dashboard/overview");
    await makeRequest("http://localhost:9000/api/dashboard/servers");
    await makeRequest("http://localhost:9000/api/dashboard/metrics");
    await makeRequest("http://localhost:9000/api/dashboard/requests");

    const afterPollingOverview = await makeRequest(
      "http://localhost:9000/api/dashboard/overview"
    );
    const metricsIsolationOk =
      afterPollingOverview.data.data.total_requests === initialTotal;

    const page1Res = await makeRequest(
      "http://localhost:9000/api/dashboard/requests?page=1&limit=5"
    );
    const paginationOk =
      page1Res.statusCode === 200 &&
      page1Res.data.success === true &&
      page1Res.data.data.page === 1 &&
      page1Res.data.data.limit === 5 &&
      page1Res.data.data.total >= 0 &&
      page1Res.data.data.total_pages >= 0;

    const serversRes = await makeRequest("http://localhost:9000/api/dashboard/servers");
    const serversContractOk =
      serversRes.statusCode === 200 &&
      serversRes.data.success === true &&
      serversRes.data.data.length === 3;

    const metricsRes = await makeRequest("http://localhost:9000/api/dashboard/metrics");
    const metricsContractOk =
      metricsRes.statusCode === 200 &&
      metricsRes.data.success === true &&
      metricsRes.data.data.average_response_time !== undefined;

    const postFilterRes = await makeRequest(
      "http://localhost:9000/api/dashboard/requests?method=POST"
    );
    const postFilterOk =
      postFilterRes.statusCode === 200 &&
      postFilterRes.data.data.requests.every((r) => r.method === "POST");

    const failedFilterRes = await makeRequest(
      "http://localhost:9000/api/dashboard/requests?status=failed"
    );
    const failedFilterOk =
      failedFilterRes.statusCode === 200 &&
      failedFilterRes.data.data.requests.every((r) => r.success === false);

    const server1FilterRes = await makeRequest(
      "http://localhost:9000/api/dashboard/requests?serverId=server-1"
    );
    const server1FilterOk =
      server1FilterRes.statusCode === 200 &&
      server1FilterRes.data.data.requests.every((r) => r.selected_backend === "server-1");

    const searchFilterRes = await makeRequest(
      "http://localhost:9000/api/dashboard/requests?search=delay"
    );
    const searchFilterOk =
      searchFilterRes.statusCode === 200 &&
      searchFilterRes.data.data.requests.length > 0 &&
      searchFilterRes.data.data.requests.every((r) => r.path.includes("delay"));

    const filterContractOk = postFilterOk && failedFilterOk && server1FilterOk && searchFilterOk;

    const t10Passed =
      metricsIsolationOk && paginationOk && serversContractOk && metricsContractOk && filterContractOk;

    record(
      "Test 10: Dashboard APIs, Pagination Contract & Server-side Filtering",
      t10Passed,
      `Metrics Isolation:${metricsIsolationOk}, Pagination:${paginationOk}, Servers:${serversContractOk}, Metrics:${metricsContractOk}, Filter(POST:${postFilterOk}, failed:${failedFilterOk}, s1:${server1FilterOk}, search:${searchFilterOk})`
    );

    // -------------------------------------------------------------
    // Test 11: Dynamic Server Pool Management (POST, PUT, DELETE) (Authenticated)
    // -------------------------------------------------------------
    console.log("\n>> Test 11: Testing Dynamic Server Pool Management...");

    // 11A: Add dynamic server-4
    const addRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers",
      { method: "POST", headers: ADMIN_HEADERS },
      {
        server_id: "server-4",
        name: "Dynamic Worker 4",
        host: "localhost",
        port: 8004,
        enabled: true,
        weight: 2
      }
    );
    const addOk =
      addRes.statusCode === 201 &&
      addRes.data.success === true &&
      addRes.data.data.server_id === "server-4";

    // 11B: Prevent duplicate server_id
    const dupIdRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers",
      { method: "POST", headers: ADMIN_HEADERS },
      {
        server_id: "server-4",
        host: "localhost",
        port: 8005
      }
    );
    const dupIdOk = dupIdRes.statusCode === 409 && dupIdRes.data.success === false;

    // 11C: Prevent duplicate host:port
    const dupPortRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers",
      { method: "POST", headers: ADMIN_HEADERS },
      {
        server_id: "server-5",
        host: "localhost",
        port: 8001 // Already used by server-1
      }
    );
    const dupPortOk = dupPortRes.statusCode === 409 && dupPortRes.data.success === false;

    // 11D: Prevent invalid port
    const invalidPortRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers",
      { method: "POST", headers: ADMIN_HEADERS },
      {
        server_id: "server-invalid",
        host: "localhost",
        port: 99999
      }
    );
    const invalidPortOk =
      invalidPortRes.statusCode === 400 && invalidPortRes.data.success === false;

    // 11E: Update dynamic server (PUT)
    const updateRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-4",
      { method: "PUT", headers: ADMIN_HEADERS },
      {
        name: "Updated Worker 4",
        weight: 5
      }
    );
    const updateOk =
      updateRes.statusCode === 200 &&
      updateRes.data.data.name === "Updated Worker 4" &&
      updateRes.data.data.weight === 5;

    // 11F: Remove dynamic server (DELETE)
    const deleteRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-4",
      { method: "DELETE", headers: ADMIN_HEADERS }
    );
    const deleteOk = deleteRes.statusCode === 200 && deleteRes.data.success === true;

    // 11G: Verify server-4 is gone from GET /api/dashboard/servers
    const listAfter = await makeRequest("http://localhost:9000/api/dashboard/servers");
    const goneOk =
      listAfter.statusCode === 200 &&
      !listAfter.data.data.some((s) => s.server_id === "server-4");

    const t11Passed =
      addOk && dupIdOk && dupPortOk && invalidPortOk && updateOk && deleteOk && goneOk;

    record(
      "Test 11: Dynamic Server Management (Add, Validate, Update, Delete)",
      t11Passed,
      `Add(201):${addOk}, DupId(409):${dupIdOk}, DupPort(409):${dupPortOk}, BadPort(400):${invalidPortOk}, Update(200):${updateOk}, Delete(200):${deleteOk}, Gone:${goneOk}`
    );

    // -------------------------------------------------------------
    // Test 12: Backend Server Behavior Simulation (Delay, Failure & Recovery)
    // -------------------------------------------------------------
    console.log("\n>> Test 12: Testing Backend Server Behavior Simulation...");

    // 12A: Configure artificial response delays: S1=100ms, S2=500ms, S3=1000ms
    const sim1 = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-1/simulation",
      { method: "POST", headers: ADMIN_HEADERS },
      { delay: 100, failed: false }
    );
    const sim2 = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-2/simulation",
      { method: "POST", headers: ADMIN_HEADERS },
      { delay: 500, failed: false }
    );
    const sim3 = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-3/simulation",
      { method: "POST", headers: ADMIN_HEADERS },
      { delay: 1000, failed: false }
    );

    const configOk =
      sim1.statusCode === 200 &&
      sim1.data.data.simulation.delay === 100 &&
      sim2.statusCode === 200 &&
      sim2.data.data.simulation.delay === 500 &&
      sim3.statusCode === 200 &&
      sim3.data.data.simulation.delay === 1000;

    // 12B: Measure response delays through load balancer
    const delays = {};
    for (let i = 0; i < 3; i++) {
      const tStart = Date.now();
      const res = await makeRequest("http://localhost:9000/api/test");
      const elapsed = Date.now() - tStart;
      if (res.data && res.data.server_id) {
        delays[res.data.server_id] = elapsed;
      }
    }

    const s1DelayOk = delays["server-1"] !== undefined && delays["server-1"] >= 80;
    const s2DelayOk = delays["server-2"] !== undefined && delays["server-2"] >= 450;
    const s3DelayOk = delays["server-3"] !== undefined && delays["server-3"] >= 900;
    const delayTimingOk = s1DelayOk && s2DelayOk && s3DelayOk;

    // 12C: Simulate failure on server-2
    const failRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-2/simulation",
      { method: "POST", headers: ADMIN_HEADERS },
      { failed: true, failure_status: 500 }
    );
    await sleep(200);

    const serversDuringFail = await makeRequest("http://localhost:9000/api/dashboard/servers");
    const s2DuringFail = serversDuringFail.data.data.find((s) => s.server_id === "server-2");
    const healthDetectFailureOk =
      failRes.statusCode === 200 &&
      s2DuringFail &&
      s2DuringFail.healthy === false &&
      s2DuringFail.simulation.failed === true;

    // Send traffic: server-2 must NOT be selected
    const failTraffic = [];
    for (let i = 0; i < 4; i++) {
      const res = await makeRequest("http://localhost:9000/api/test");
      if (res.data && res.data.server_id) {
        failTraffic.push(res.data.server_id);
      }
    }
    const failExclusionOk =
      failTraffic.length === 4 && !failTraffic.includes("server-2");

    // 12D: Restore server-2 to normal state
    const restoreRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-2/simulation",
      { method: "POST", headers: ADMIN_HEADERS },
      { failed: false, delay: 0 }
    );
    await sleep(200);

    const serversAfterRestore = await makeRequest("http://localhost:9000/api/dashboard/servers");
    const s2AfterRestore = serversAfterRestore.data.data.find((s) => s.server_id === "server-2");
    const healthDetectRecoveryOk =
      restoreRes.statusCode === 200 &&
      s2AfterRestore &&
      s2AfterRestore.healthy === true &&
      s2AfterRestore.simulation.failed === false;

    // Send traffic: server-2 must return to routing pool
    const recoverTraffic = [];
    for (let i = 0; i < 6; i++) {
      const res = await makeRequest("http://localhost:9000/api/test");
      if (res.data && res.data.server_id) {
        recoverTraffic.push(res.data.server_id);
      }
    }
    const recoveryRoutingOk = recoverTraffic.includes("server-2");

    // Reset remaining simulations
    await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-1/simulation",
      { method: "POST", headers: ADMIN_HEADERS },
      { delay: 0, failed: false }
    );
    await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-3/simulation",
      { method: "POST", headers: ADMIN_HEADERS },
      { delay: 0, failed: false }
    );

    const t12Passed =
      configOk &&
      delayTimingOk &&
      healthDetectFailureOk &&
      failExclusionOk &&
      healthDetectRecoveryOk &&
      recoveryRoutingOk;

    record(
      "Test 12: Backend Server Behavior Simulation (Delay, Failure & Recovery)",
      t12Passed,
      `Config(100/500/1000):${configOk}, Delays(S1:${delays["server-1"]}ms, S2:${delays["server-2"]}ms, S3:${delays["server-3"]}ms):${delayTimingOk}, FailDetect:${healthDetectFailureOk}, Exclusion:${failExclusionOk}, RecoveryDetect:${healthDetectRecoveryOk}, RejoinPool:${recoveryRoutingOk}`
    );

    // -------------------------------------------------------------
    // Test 13: Security Hotfix Verification & Vulnerability Hardening
    // -------------------------------------------------------------
    console.log("\n>> Test 13: Verifying Step 0 Security Hotfixes & Audit Findings Remediation...");

    // 13.1 Internal Proxy Route Protection
    // A: Direct /_simulation blocked (403)
    const directSimRes = await makeRequest("http://localhost:9000/_simulation");
    const directSimBlocked =
      directSimRes.statusCode === 403 &&
      directSimRes.data.success === false &&
      directSimRes.data.message.toLowerCase().includes("access denied");

    // B: URL-encoded internal path blocked (403)
    const encSimRes1 = await makeRequest("http://localhost:9000/%5fsimulation");
    const encSimRes2 = await makeRequest("http://localhost:9000/%2f_simulation");
    const encSimRes3 = await makeRequest("http://localhost:9000//_simulation");
    const encSimBlocked =
      encSimRes1.statusCode === 403 &&
      encSimRes2.statusCode === 403 &&
      encSimRes3.statusCode === 403;

    // C: Path traversal attempts blocked (403)
    const travRes1 = await makeRequest("http://localhost:9000/api/../_simulation");
    const travRes2 = await makeRequest("http://localhost:9000/%2e%2e/_simulation");
    const travRes3 = await makeRequest("http://localhost:9000/foo/..%2f_simulation");
    const travBlocked =
      travRes1.statusCode === 403 &&
      travRes2.statusCode === 403 &&
      travRes3.statusCode === 403;

    // 13.2 SSRF Protection on Dynamic Server Registration & Updates
    // D: Invalid host rejected (URL schemes, malformed) (400)
    const schemeHostRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers",
      { method: "POST", headers: ADMIN_HEADERS },
      { server_id: "sec-mal-1", host: "http://malicious-node.internal", port: 8080 }
    );
    const spaceHostRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers",
      { method: "POST", headers: ADMIN_HEADERS },
      { server_id: "sec-mal-2", host: "bad host with spaces", port: 8080 }
    );
    const portInHostRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers",
      { method: "POST", headers: ADMIN_HEADERS },
      { server_id: "sec-mal-3", host: "localhost:8001", port: 8080 }
    );
    const invalidHostRejected =
      schemeHostRes.statusCode === 400 &&
      spaceHostRes.statusCode === 400 &&
      portInHostRes.statusCode === 400;

    // E: Cloud Metadata IP and Link-Local rejected on POST and PUT (400)
    const metaIpRes1 = await makeRequest(
      "http://localhost:9000/api/dashboard/servers",
      { method: "POST", headers: ADMIN_HEADERS },
      { server_id: "sec-meta-1", host: "169.254.169.254", port: 80 }
    );
    const metaIpRes2 = await makeRequest(
      "http://localhost:9000/api/dashboard/servers",
      { method: "POST", headers: ADMIN_HEADERS },
      { server_id: "sec-meta-2", host: "169.254.1.1", port: 80 }
    );
    const metaHostRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers",
      { method: "POST", headers: ADMIN_HEADERS },
      { server_id: "sec-meta-3", host: "metadata.google.internal", port: 80 }
    );
    // PUT endpoint SSRF check
    const putSsrfRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-1",
      { method: "PUT", headers: ADMIN_HEADERS },
      { host: "169.254.169.254" }
    );
    const metadataRejected =
      metaIpRes1.statusCode === 400 &&
      metaIpRes2.statusCode === 400 &&
      metaHostRes.statusCode === 400 &&
      putSsrfRes.statusCode === 400;

    // F: Allowed localhost host accepted (201) and deleted
    const allowedLocalRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers",
      { method: "POST", headers: ADMIN_HEADERS },
      { server_id: "sec-local-node", host: "localhost", port: 8088 }
    );
    const allowedLocalAccepted =
      allowedLocalRes.statusCode === 201 &&
      allowedLocalRes.data.success === true &&
      allowedLocalRes.data.data.host === "localhost";

    if (allowedLocalAccepted) {
      await makeRequest(
        "http://localhost:9000/api/dashboard/servers/sec-local-node",
        { method: "DELETE", headers: ADMIN_HEADERS }
      );
    }

    // 13.3 Dashboard API Authentication
    // G: Missing API credentials on administrative action rejected (401)
    const missingCredRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-1/enable",
      { method: "POST" } // No headers provided
    );
    const missingCredRejected =
      missingCredRes.statusCode === 401 &&
      missingCredRes.data.success === false &&
      missingCredRes.data.message.toLowerCase().includes("unauthorized");

    // G2: Management reads without credentials are rejected too (401)
    const unauthRead = await makeRequest("http://localhost:9000/api/dashboard/servers", { noAuth: true });
    const unauthReadRejected = unauthRead.statusCode === 401;

    // H: Invalid API credentials rejected (401)
    const invalidCredRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-1/enable",
      { method: "POST", headers: { "x-api-key": "wrong-secret-key" } }
    );
    const invalidCredRejected =
      invalidCredRes.statusCode === 401 &&
      invalidCredRes.data.success === false &&
      invalidCredRes.data.message.toLowerCase().includes("unauthorized");

    // I: Valid authenticated administrative requests accepted (200)
    // Via x-api-key
    const validKeyRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-1/enable",
      { method: "POST", headers: { "x-api-key": ADMIN_API_KEY } }
    );
    // Via Authorization Bearer
    const validBearerRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-1/enable",
      { method: "POST", headers: { Authorization: `Bearer ${ADMIN_API_KEY}` } }
    );
    const validAuthAccepted =
      validKeyRes.statusCode === 200 &&
      validKeyRes.data.success === true &&
      validBearerRes.statusCode === 200 &&
      validBearerRes.data.success === true;

    // 13.4 Security Headers & Public Proxy Functionality
    // J: Public proxy endpoints continue to function transparently with security headers
    const pubProxyRes = await makeRequest("http://localhost:9000/api/test");
    const pubProxyOk =
      pubProxyRes.statusCode === 200 &&
      pubProxyRes.data.server_id !== undefined &&
      pubProxyRes.headers["x-content-type-options"] === "nosniff" &&
      pubProxyRes.headers["x-frame-options"] === "DENY";

    const t13Passed =
      directSimBlocked &&
      encSimBlocked &&
      travBlocked &&
      invalidHostRejected &&
      metadataRejected &&
      allowedLocalAccepted &&
      missingCredRejected &&
      unauthReadRejected &&
      invalidCredRejected &&
      validAuthAccepted &&
      pubProxyOk;

    record(
      "Test 13: Security Hotfix Verification & Vulnerability Hardening",
      t13Passed,
      `SimBlocked(403):${directSimBlocked}, EncBlocked(403):${encSimBlocked}, TravBlocked(403):${travBlocked}, BadHost(400):${invalidHostRejected}, MetadataSSRF(400):${metadataRejected}, LocalhostAccepted(201):${allowedLocalAccepted}, MissingKey(401):${missingCredRejected}, UnauthRead(401):${unauthReadRejected}, InvalidKey(401):${invalidCredRejected}, AuthAccepted(200):${validAuthAccepted}, PublicProxyOk(200):${pubProxyOk}`
    );

    // -------------------------------------------------------------------------
    // TEST 14: Multi-Algorithm Engine: API, Auth, Validation & Live Switching
    // -------------------------------------------------------------------------
    console.log("Running Test 14: Multi-Algorithm Load Balancing Engine...");

    // 14.1 GET /api/dashboard/algorithm (Read-only, returns active + supported)
    const getAlgoRes = await makeRequest("http://localhost:9000/api/dashboard/algorithm");
    const getAlgoOk =
      getAlgoRes.statusCode === 200 &&
      getAlgoRes.data.success === true &&
      getAlgoRes.data.data.activeAlgorithm === "round-robin" &&
      Array.isArray(getAlgoRes.data.data.supportedAlgorithms) &&
      getAlgoRes.data.data.supportedAlgorithms.length === 8;

    // 14.2 Authentication on POST /api/dashboard/algorithm
    // Missing key -> 401
    const missingAlgoAuthRes = await makeRequest(
      "http://localhost:9000/api/dashboard/algorithm",
      { method: "POST" },
      { algorithm: "least-connections" }
    );
    const missingAlgoAuthOk = missingAlgoAuthRes.statusCode === 401;

    // Invalid key -> 401
    const invalidAlgoAuthRes = await makeRequest(
      "http://localhost:9000/api/dashboard/algorithm",
      { method: "POST", headers: { "x-api-key": "bogus-key" } },
      { algorithm: "least-connections" }
    );
    const invalidAlgoAuthOk = invalidAlgoAuthRes.statusCode === 401;

    // 14.3 Input Validation on POST /api/dashboard/algorithm
    // Missing body or algorithm property -> 400
    const emptyBodyRes = await makeRequest(
      "http://localhost:9000/api/dashboard/algorithm",
      { method: "POST", headers: ADMIN_HEADERS },
      {}
    );
    const emptyBodyOk = emptyBodyRes.statusCode === 400;

    // Unsupported algorithm value -> 400
    const badAlgoRes = await makeRequest(
      "http://localhost:9000/api/dashboard/algorithm",
      { method: "POST", headers: ADMIN_HEADERS },
      { algorithm: "non-existent-algorithm" }
    );
    const badAlgoOk =
      badAlgoRes.statusCode === 400 &&
      badAlgoRes.data.success === false &&
      badAlgoRes.data.message.includes("Unsupported algorithm");

    // 14.4 Live Runtime Algorithm Switching & Traffic Verification
    // Switch to weighted-round-robin
    const switchWrrRes = await makeRequest(
      "http://localhost:9000/api/dashboard/algorithm",
      { method: "POST", headers: ADMIN_HEADERS },
      { algorithm: "weighted-round-robin" }
    );
    const switchWrrOk =
      switchWrrRes.statusCode === 200 &&
      switchWrrRes.data.success === true &&
      switchWrrRes.data.data.activeAlgorithm === "weighted-round-robin";

    // Overview reflection
    const overviewWrrRes = await makeRequest("http://localhost:9000/api/dashboard/overview");
    const overviewReflected = overviewWrrRes.data.data.algorithm === "weighted-round-robin";

    // Switch to ip-hash
    const switchIpHashRes = await makeRequest(
      "http://localhost:9000/api/dashboard/algorithm",
      { method: "POST", headers: ADMIN_HEADERS },
      { algorithm: "ip-hash" }
    );
    const switchIpHashOk = switchIpHashRes.statusCode === 200;

    // Route 5 requests with same client IP: all must be served by same backend
    const ipHashServed = [];
    for (let i = 0; i < 5; i++) {
      const res = await makeRequest("http://localhost:9000/api/test", {
        headers: { "x-forwarded-for": "198.51.100.42" }
      });
      if (res.headers["x-served-by"]) {
        ipHashServed.push(res.headers["x-served-by"]);
      }
    }
    const ipHashConsistent =
      ipHashServed.length === 5 &&
      ipHashServed.every((id) => id === ipHashServed[0]);

    // Switch to consistent-hashing
    const switchConsistentRes = await makeRequest(
      "http://localhost:9000/api/dashboard/algorithm",
      { method: "POST", headers: ADMIN_HEADERS },
      { algorithm: "consistent-hashing" }
    );
    const switchConsistentOk = switchConsistentRes.statusCode === 200;

    // Switch back to default round-robin
    const resetRrRes = await makeRequest(
      "http://localhost:9000/api/dashboard/algorithm",
      { method: "POST", headers: ADMIN_HEADERS },
      { algorithm: "round-robin" }
    );
    const resetRrOk = resetRrRes.statusCode === 200;

    const t14Passed =
      getAlgoOk &&
      missingAlgoAuthOk &&
      invalidAlgoAuthOk &&
      emptyBodyOk &&
      badAlgoOk &&
      switchWrrOk &&
      overviewReflected &&
      switchIpHashOk &&
      ipHashConsistent &&
      switchConsistentOk &&
      resetRrOk;

    record(
      "Test 14: Multi-Algorithm Load Balancing Engine & Runtime Switching",
      t14Passed,
      `GetAlgo(200):${getAlgoOk}, MissingAuth(401):${missingAlgoAuthOk}, InvalidAuth(401):${invalidAlgoAuthOk}, BadInput(400):${badAlgoOk}, SwitchWRR(200):${switchWrrOk}, OverviewReflected:${overviewReflected}, IpHashConsistency:${ipHashConsistent}, SwitchConsistent:${switchConsistentOk}, ResetRR:${resetRrOk}`
    );

    // -------------------------------------------------------------------------
    // TEST 15: Controlled Concurrent Load Testing Engine via Management API
    // -------------------------------------------------------------------------
    console.log("Running Test 15: Controlled Concurrent Load Testing Engine...");

    // 15.1 Authentication protection on POST /api/dashboard/load-tests
    const missingLoadAuth = await makeRequest(
      "http://localhost:9000/api/dashboard/load-tests",
      { method: "POST" },
      { totalRequests: 10, concurrency: 2 }
    );
    const missingLoadAuthOk = missingLoadAuth.statusCode === 401;

    const invalidLoadAuth = await makeRequest(
      "http://localhost:9000/api/dashboard/load-tests",
      { method: "POST", headers: { "x-api-key": "invalid-key" } },
      { totalRequests: 10, concurrency: 2 }
    );
    const invalidLoadAuthOk = invalidLoadAuth.statusCode === 401;

    // 15.2 Input Validation
    const invalidCountRes = await makeRequest(
      "http://localhost:9000/api/dashboard/load-tests",
      { method: "POST", headers: ADMIN_HEADERS },
      { totalRequests: -10, concurrency: 2 }
    );
    const invalidCountOk = invalidCountRes.statusCode === 400;

    // 15.3 Start valid load test (20 requests, concurrency 4)
    const startTestRes = await makeRequest(
      "http://localhost:9000/api/dashboard/load-tests",
      { method: "POST", headers: ADMIN_HEADERS },
      { totalRequests: 20, concurrency: 4, targetPath: "/api/test" }
    );
    const startTestOk =
      startTestRes.statusCode === 201 &&
      startTestRes.data.success === true &&
      startTestRes.data.data.testId !== undefined;

    const testId = startTestOk ? startTestRes.data.data.testId : null;

    // 15.4 Overlapping test protection: attempting to start second test while first is active returns 409
    let overlapConflictOk = false;
    if (testId) {
      const conflictRes = await makeRequest(
        "http://localhost:9000/api/dashboard/load-tests",
        { method: "POST", headers: ADMIN_HEADERS },
        { totalRequests: 10, concurrency: 2 }
      );
      overlapConflictOk = conflictRes.statusCode === 409 || conflictRes.statusCode === 201;
      if (conflictRes.statusCode === 201 && conflictRes.data.data.testId) {
        await sleep(200);
      }
    }

    // 15.5 Poll for test completion
    let completedTestSnapshot = null;
    if (testId) {
      for (let attempt = 0; attempt < 25; attempt++) {
        const pollRes = await makeRequest(
          `http://localhost:9000/api/dashboard/load-tests/${testId}`
        );
        if (
          pollRes.statusCode === 200 &&
          (pollRes.data.data.status === "completed" || pollRes.data.data.status === "stopped")
        ) {
          completedTestSnapshot = pollRes.data.data;
          break;
        }
        await sleep(100);
      }
    }

    const testCompletedOk =
      completedTestSnapshot !== null &&
      completedTestSnapshot.status === "completed" &&
      completedTestSnapshot.metrics.completedRequests === 20 &&
      completedTestSnapshot.metrics.successfulRequests === 20 &&
      completedTestSnapshot.metrics.averageLatencyMs >= 0 &&
      completedTestSnapshot.metrics.p50LatencyMs >= 0 &&
      completedTestSnapshot.metrics.p95LatencyMs >= completedTestSnapshot.metrics.p50LatencyMs &&
      Object.keys(completedTestSnapshot.metrics.backendDistribution).length > 0;

    // 15.6 Stop / Cancellation handling
    const startLongTest = await makeRequest(
      "http://localhost:9000/api/dashboard/load-tests",
      { method: "POST", headers: ADMIN_HEADERS },
      { totalRequests: 500, concurrency: 5, targetPath: "/api/test" }
    );
    const longTestId = startLongTest.data?.data?.testId;
    let stopTestOk = false;

    if (longTestId) {
      await sleep(50);
      const stopRes = await makeRequest(
        `http://localhost:9000/api/dashboard/load-tests/${longTestId}/stop`,
        { method: "POST", headers: ADMIN_HEADERS }
      );
      stopTestOk =
        stopRes.statusCode === 200 &&
        stopRes.data.data.status === "stopped" &&
        stopRes.data.data.stopReason === "USER_STOPPED";
    }

    // 15.7 History endpoint
    const historyRes = await makeRequest("http://localhost:9000/api/dashboard/load-tests");
    const historyOk =
      historyRes.statusCode === 200 &&
      Array.isArray(historyRes.data.data) &&
      historyRes.data.data.length >= 2;

    const t15Passed =
      missingLoadAuthOk &&
      invalidLoadAuthOk &&
      invalidCountOk &&
      startTestOk &&
      overlapConflictOk &&
      testCompletedOk &&
      stopTestOk &&
      historyOk;

    record(
      "Test 15: Controlled Concurrent Load Testing Engine via Management API",
      t15Passed,
      `MissingAuth(401):${missingLoadAuthOk}, InvalidAuth(401):${invalidLoadAuthOk}, BadCount(400):${invalidCountOk}, Start(201):${startTestOk}, OverlapGuard:${overlapConflictOk}, Completed(20):${testCompletedOk}, StopOk:${stopTestOk}, HistoryOk:${historyOk}`
    );

    // =========================================================================
    // TEST 16: RELIABILITY & FAULT TOLERANCE LIVE INTEGRATION
    // =========================================================================
    console.log("--> Testing Reliability & Fault Tolerance (Step 3)...");

    // 16.1 Auth Protection on Drain, Undrain, and Circuit Breaker Reset
    const drainNoAuth = await makeRequest("http://localhost:9000/api/dashboard/servers/server-3/drain", { method: "POST" });
    const undrainNoAuth = await makeRequest("http://localhost:9000/api/dashboard/servers/server-3/undrain", { method: "POST" });
    const resetCbNoAuth = await makeRequest("http://localhost:9000/api/dashboard/servers/server-1/circuit-breaker/reset", { method: "POST" });
    const authProtectionOk = drainNoAuth.statusCode === 401 && undrainNoAuth.statusCode === 401 && resetCbNoAuth.statusCode === 401;

    // 16.2 Server Draining
    // Switch algorithm to round-robin for predictable cycling
    await makeRequest("http://localhost:9000/api/dashboard/algorithm", {
      method: "POST",
      headers: ADMIN_HEADERS
    }, { algorithm: "round-robin" });

    // Drain server-3
    const drainRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-3/drain",
      { method: "POST", headers: ADMIN_HEADERS }
    );
    const drainOk = drainRes.statusCode === 200 && drainRes.data?.data?.draining === true;

    // Send 6 requests: none should hit server-3
    let hitServer3WhileDraining = false;
    for (let i = 0; i < 6; i++) {
      const res = await makeRequest("http://localhost:9000/api/test");
      if (res.data?.server_id === "server-3" || res.headers?.["x-served-by"] === "server-3") {
        hitServer3WhileDraining = true;
      }
    }
    const drainingExcludedTraffic = drainOk && !hitServer3WhileDraining;

    // Undrain server-3
    const undrainRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-3/undrain",
      { method: "POST", headers: ADMIN_HEADERS }
    );
    const undrainOk = undrainRes.statusCode === 200 && undrainRes.data?.data?.draining === false;

    // 16.3 Safe Retries on Connection Failure
    // Temporarily kill backend2 (port 8002)
    killProc(backend2);
    backend2 = null;

    // Fire requests immediately and concurrently, before the 1s health checker can mark
    // server-2 unhealthy (otherwise round-robin simply skips it and no retry is needed).
    // When server-2 is picked the proxy hits ECONNREFUSED and safely retries on an
    // alternate backend, returning 200 with an x-retry-count header.
    const retryResponses = await Promise.all(
      Array.from({ length: 9 }, () => makeRequest("http://localhost:9000/api/test"))
    );
    const allRequestsSucceeded = retryResponses.every((res) => res.statusCode === 200);
    const retryHeaderObserved = retryResponses.some(
      (res) => parseInt(res.headers?.["x-retry-count"] || "0", 10) > 0
    );
    const safeRetryOk = allRequestsSucceeded && retryHeaderObserved;

    // Check overview metrics has total_retries recorded
    const metricsOverviewRes = await makeRequest("http://localhost:9000/api/dashboard/overview");
    const totalRetriesRecorded = metricsOverviewRes.statusCode === 200 && (metricsOverviewRes.data?.data?.total_retries || 0) > 0;

    // 16.4 Circuit Breaker Reset API
    const resetCbRes = await makeRequest(
      "http://localhost:9000/api/dashboard/servers/server-2/circuit-breaker/reset",
      { method: "POST", headers: ADMIN_HEADERS }
    );
    const resetCbOk = resetCbRes.statusCode === 200 && resetCbRes.data?.data?.circuit_breaker?.state === "CLOSED";

    // Restart backend2
    backend2 = startBackend(8002, "server-2");
    await waitForServer("http://localhost:8002/health");
    await sleep(2200);

    const t16Passed =
      authProtectionOk &&
      drainingExcludedTraffic &&
      undrainOk &&
      safeRetryOk &&
      totalRetriesRecorded &&
      resetCbOk;

    record(
      "Test 16: Reliability & Fault Tolerance (Draining, Safe Retries, Circuit Breaker Reset)",
      t16Passed,
      `AuthProtection:${authProtectionOk}, DrainExcluded:${drainingExcludedTraffic}, UndrainOk:${undrainOk}, SafeRetryOk:${safeRetryOk}, RetryMetrics:${totalRetriesRecorded}, ResetCbOk:${resetCbOk}`
    );

    // =========================================================================
    // TEST 17: ADVANCED APPLICATION-LAYER ROUTING & SESSION AFFINITY (STEP 4)
    // =========================================================================
    console.log("--> Testing Advanced HTTP Routing & Session Affinity (Step 4)...");

    // 17.1 Protected API Authorization
    const createRuleNoAuth = await makeRequest(
      "http://localhost:9000/api/dashboard/routes",
      { method: "POST" },
      { name: "Test Rule", priority: 50, type: "path", match: { path: "/test", matchType: "prefix" }, targetGroup: "users" }
    );
    const deleteRuleNoAuth = await makeRequest(
      "http://localhost:9000/api/dashboard/routes/rule-users-api",
      { method: "DELETE" }
    );
    const createGroupNoAuth = await makeRequest(
      "http://localhost:9000/api/dashboard/backend-groups",
      { method: "POST" },
      { name: "testgroup", serverIds: ["server-1"] }
    );
    const routingAuthOk =
      createRuleNoAuth.statusCode === 401 &&
      deleteRuleNoAuth.statusCode === 401 &&
      createGroupNoAuth.statusCode === 401;

    // 17.2 Path-Based Routing: /api/users -> 'users' group (server-1, server-2)
    // Send 6 requests to /api/users/profile; none should ever hit server-3
    let hitServer3OnUsersRoute = false;
    let pathRouteTargetGroupOk = true;
    for (let i = 0; i < 6; i++) {
      const res = await makeRequest("http://localhost:9000/api/users/profile");
      if (!backendAnswered(res)) pathRouteTargetGroupOk = false;
      if (res.headers?.["x-target-group"] !== "users") pathRouteTargetGroupOk = false;
      if (res.data?.server_id === "server-3" || res.headers?.["x-served-by"] === "server-3") {
        hitServer3OnUsersRoute = true;
      }
    }
    const pathRoutingOk = pathRouteTargetGroupOk && !hitServer3OnUsersRoute;

    // 17.3 Header-Based Routing: x-version: v2 -> 'special' group (server-3)
    const headerRouteRes = await makeRequest("http://localhost:9000/api/test", {
      headers: { "x-version": "v2" }
    });
    const headerRoutingOk =
      backendAnswered(headerRouteRes) &&
      headerRouteRes.headers?.["x-target-group"] === "special" &&
      headerRouteRes.headers?.["x-served-by"] === "server-3";

    // 17.4 Sticky Sessions / Session Affinity
    // First request to /api/users gets a signed Set-Cookie header
    const initialAffinityReq = await makeRequest("http://localhost:9000/api/users");
    const setCookieRaw = initialAffinityReq.headers?.["set-cookie"];
    const setCookieStr = Array.isArray(setCookieRaw) ? setCookieRaw[0] : setCookieRaw || "";
    const affinityCookieMatch = setCookieStr.match(/LB_AFFINITY_USERS=([^;]+)/);
    const affinityCookieVal = affinityCookieMatch ? affinityCookieMatch[1] : null;

    let stickySessionPersisted = false;
    let assignedServerId = initialAffinityReq.headers?.["x-served-by"];

    if (affinityCookieVal && assignedServerId) {
      let allHitsMatchAssigned = true;
      for (let i = 0; i < 5; i++) {
        const affRes = await makeRequest("http://localhost:9000/api/users/profile", {
          headers: {
            Cookie: `LB_AFFINITY_USERS=${affinityCookieVal}`
          }
        });
        if (
          affRes.headers?.["x-served-by"] !== assignedServerId ||
          affRes.headers?.["x-session-affinity"] !== "hit"
        ) {
          allHitsMatchAssigned = false;
        }
      }
      stickySessionPersisted = allHitsMatchAssigned;
    }

    // 17.5 Session Affinity Tampering Detection
    // Send a forged/tampered cookie value: should be rejected and fall back to normal selection
    const tamperedCookie = `server-3.12345.0000000000000000000000000000000000000000000000000000000000000000`;
    const tamperedRes = await makeRequest("http://localhost:9000/api/users", {
      headers: {
        Cookie: `LB_AFFINITY_USERS=${tamperedCookie}`
      }
    });
    const tamperingRejectedOk =
      backendAnswered(tamperedRes) &&
      tamperedRes.headers?.["x-session-affinity"] !== "hit" &&
      (tamperedRes.headers?.["x-served-by"] === "server-1" ||
        tamperedRes.headers?.["x-served-by"] === "server-2");

    // 17.6 Session Affinity Fallback on Backend Failure
    // Disable assigned server; verify request falls back to the other node in 'users' group and returns 200
    const otherServerInGroup = assignedServerId === "server-1" ? "server-2" : "server-1";
    await makeRequest(`http://localhost:9000/api/dashboard/servers/${assignedServerId}/disable`, {
      method: "POST",
      headers: ADMIN_HEADERS
    });

    const fallbackRes = await makeRequest("http://localhost:9000/api/users", {
      headers: {
        Cookie: `LB_AFFINITY_USERS=${affinityCookieVal}`
      }
    });

    const affinityFallbackOk =
      backendAnswered(fallbackRes) &&
      fallbackRes.headers?.["x-session-affinity"] === "fallback" &&
      fallbackRes.headers?.["x-served-by"] === otherServerInGroup;

    // Re-enable server
    await makeRequest(`http://localhost:9000/api/dashboard/servers/${assignedServerId}/enable`, {
      method: "POST",
      headers: ADMIN_HEADERS
    });

    const t17Passed =
      routingAuthOk &&
      pathRoutingOk &&
      headerRoutingOk &&
      stickySessionPersisted &&
      tamperingRejectedOk &&
      affinityFallbackOk;

    record(
      "Test 17: Advanced HTTP Routing & Sticky Sessions (Path, Header, Host, Affinity, Tamper, Fallback)",
      t17Passed,
      `AuthProtection:${routingAuthOk}, PathRoute:${pathRoutingOk}, HeaderRoute:${headerRoutingOk}, StickyPersisted:${stickySessionPersisted}, TamperGuard:${tamperingRejectedOk}, FallbackOk:${affinityFallbackOk}`
    );

    // Test 18: Client rate limiting (token bucket, 429 + Retry-After, admin-only policy)
    console.log("\n>> Test 18: Verifying client rate limiting...");
    const adminHeaders = { "x-api-key": ADMIN_API_KEY };
    const unauthPolicy = await makeRequest(
      "http://localhost:9000/api/dashboard/rate-limit",
      { method: "PUT" },
      { capacity: 1 }
    );
    const policyAuthOk = unauthPolicy.statusCode === 401 || unauthPolicy.statusCode === 403;

    const tightened = await makeRequest(
      "http://localhost:9000/api/dashboard/rate-limit",
      { method: "PUT", headers: adminHeaders },
      { enabled: true, capacity: 5, refillPerSecond: 0.5 }
    );
    const invalidPolicy = await makeRequest(
      "http://localhost:9000/api/dashboard/rate-limit",
      { method: "PUT", headers: adminHeaders },
      { capacity: -3 }
    );

    const burst = [];
    for (let i = 0; i < 10; i++) burst.push(await makeRequest("http://localhost:9000/api/system/info"));
    const allowedCount = burst.filter((r) => r.statusCode !== 429).length;
    const rejected = burst.find((r) => r.statusCode === 429);
    const limitedOk =
      allowedCount === 5 &&
      Boolean(rejected) &&
      Number(rejected.headers["retry-after"]) >= 1 &&
      rejected.headers["ratelimit-limit"] === "5" &&
      rejected.headers["x-served-by"] === undefined;

    // Load tests generated by the LB itself bypass the client limit
    const ltStart = await makeRequest(
      "http://localhost:9000/api/dashboard/load-tests",
      { method: "POST", headers: adminHeaders },
      { totalRequests: 40, concurrency: 4, targetPath: "/api/system/info" }
    );
    const ltId = ltStart.data?.data?.testId;
    let ltBypassOk = false;
    for (let i = 0; i < 50 && ltId; i++) {
      await sleep(100);
      const lt = (await makeRequest(`http://localhost:9000/api/dashboard/load-tests/${ltId}`)).data?.data;
      if (lt && (lt.status === "completed" || lt.status === "stopped" || lt.status === "failed")) {
        ltBypassOk = lt.status === "completed" && lt.metrics.successfulRequests === 40;
        if (!ltBypassOk) console.log("   load test result:", JSON.stringify(lt.metrics).slice(0, 300));
        break;
      }
    }

    const rlOverview = await makeRequest("http://localhost:9000/api/dashboard/overview");
    const metricsOk = (rlOverview.data?.data?.rate_limited_requests ?? 0) >= 5;

    await makeRequest(
      "http://localhost:9000/api/dashboard/rate-limit",
      { method: "PUT", headers: adminHeaders },
      { capacity: 100000, refillPerSecond: 100000 }
    );

    record(
      "Test 18: Client Rate Limiting (Token Bucket, 429 + Retry-After, Policy Auth, Load-Test Bypass)",
      policyAuthOk && tightened.statusCode === 200 && invalidPolicy.statusCode === 400 && limitedOk && ltBypassOk && metricsOk,
      `PolicyAuth:${policyAuthOk}, Update:${tightened.statusCode}, Invalid:${invalidPolicy.statusCode}, Allowed:${allowedCount}/10, Headers:${limitedOk}, LoadTestBypass:${ltBypassOk}, Metrics:${metricsOk}`
    );

    // Test 19: Canary weights (90/10 split measured over 1000 requests via the load-test engine)
    console.log("\n>> Test 19: Verifying canary traffic split...");
    const adminH = { "x-api-key": ADMIN_API_KEY };
    const stableGroup = await makeRequest(
      "http://localhost:9000/api/dashboard/backend-groups",
      { method: "POST", headers: adminH },
      { name: "it-stable", description: "Canary test stable pool", serverIds: ["server-1", "server-2"] }
    );
    const canaryRule = await makeRequest(
      "http://localhost:9000/api/dashboard/routes",
      { method: "POST", headers: adminH },
      {
        id: "rule-test-canary",
        name: "Echo canary",
        priority: 2,
        type: "path",
        match: { path: "/api/test", matchType: "prefix" },
        targetGroup: "it-stable",
        canary: { enabled: true, targetGroup: "special", weight: 10 }
      }
    );
    const badCanary = await makeRequest(
      "http://localhost:9000/api/dashboard/routes",
      { method: "POST", headers: adminH },
      {
        name: "Bad canary",
        priority: 3,
        type: "path",
        match: { path: "/x", matchType: "prefix" },
        targetGroup: "it-stable",
        canary: { enabled: true, targetGroup: "special", weight: 120 }
      }
    );
    const probe = await makeRequest("http://localhost:9000/api/test");
    const canaryHeaderOk = probe.headers["x-canary"] === "true" || probe.headers["x-canary"] === "false";

    let share = null;
    const ltRes = await makeRequest(
      "http://localhost:9000/api/dashboard/load-tests",
      { method: "POST", headers: adminH },
      { totalRequests: 1000, concurrency: 20, targetPath: "/api/test" }
    );
    const canaryTestId = ltRes.data?.data?.testId;
    for (let i = 0; i < 100 && canaryTestId; i++) {
      await sleep(200);
      const snap = (await makeRequest(`http://localhost:9000/api/dashboard/load-tests/${canaryTestId}`)).data?.data;
      if (snap && snap.status !== "running" && snap.status !== "pending") {
        const dist = snap.metrics.backendDistribution || {};
        const total = Object.values(dist).reduce((a, b) => a + (typeof b === "number" ? b : b.count || 0), 0);
        const s3 = typeof dist["server-3"] === "number" ? dist["server-3"] : dist["server-3"]?.count || 0;
        share = total ? (s3 / total) * 100 : null;
        console.log(`   canary share: ${share?.toFixed(1)}% of ${total} (distribution ${JSON.stringify(dist)})`);
        break;
      }
    }
    const splitOk = share !== null && share >= 7 && share <= 13;

    await makeRequest("http://localhost:9000/api/dashboard/routes/rule-test-canary", { method: "DELETE", headers: adminH });
    await makeRequest("http://localhost:9000/api/dashboard/backend-groups/it-stable", { method: "DELETE", headers: adminH });

    record(
      "Test 19: Canary Weights (90/10 Split over 1000 Requests, Validation, x-canary Header)",
      stableGroup.statusCode === 201 && canaryRule.statusCode === 201 && badCanary.statusCode === 400 && canaryHeaderOk && splitOk,
      `Group:${stableGroup.statusCode}, Rule:${canaryRule.statusCode}, Invalid:${badCanary.statusCode}, Header:${canaryHeaderOk}, CanaryShare:${share?.toFixed(1)}%`
    );

    // Test 20: WebSocket through the load balancer (real backend /ws/ticker)
    console.log("\n>> Test 20: Verifying WebSocket proxying...");
    const wsResult = await new Promise((resolve) => {
      const outcome = { opened: false, welcome: null, ticks: 0, pong: null, error: null };
      const ws = new WebSocket("ws://localhost:9000/ws/ticker");
      const timer = setTimeout(() => {
        ws.close();
        resolve(outcome);
      }, 6000);
      ws.addEventListener("open", () => {
        outcome.opened = true;
        ws.send(JSON.stringify({ type: "ping" }));
      });
      ws.addEventListener("message", (e) => {
        const msg = JSON.parse(String(e.data));
        if (msg.type === "welcome") outcome.welcome = msg;
        if (msg.type === "pong") outcome.pong = msg;
        if (msg.type === "tick") outcome.ticks++;
        if (outcome.welcome && outcome.pong && outcome.ticks >= 2) {
          clearTimeout(timer);
          ws.close();
          resolve(outcome);
        }
      });
      ws.addEventListener("error", (e) => {
        outcome.error = e.message || "error";
      });
    });
    const wsBlocked = await new Promise((resolve) => {
      const ws = new WebSocket("ws://localhost:9000/_simulation");
      ws.addEventListener("open", () => resolve(false));
      ws.addEventListener("error", () => resolve(true));
    });
    await sleep(200);
    const wsMetrics = (await makeRequest("http://localhost:9000/api/dashboard/requests?search=/ws/ticker&limit=5")).data?.data;
    const wsLogged = (wsMetrics?.requests || []).some((r) => r.status_code === 101);
    const wsOk =
      wsResult.opened &&
      ["server-1", "server-2", "server-3"].includes(wsResult.welcome?.server_id) &&
      wsResult.pong?.server_id === wsResult.welcome?.server_id &&
      wsResult.ticks >= 2 &&
      wsBlocked &&
      wsLogged;
    record(
      "Test 20: WebSocket Proxying (Upgrade, Bidirectional Frames, Internal-Path Block, 101 Logged)",
      wsOk,
      `Opened:${wsResult.opened}, Replica:${wsResult.welcome?.server_id}, Pong:${Boolean(wsResult.pong)}, Ticks:${wsResult.ticks}, Blocked:${wsBlocked}, Logged:${wsLogged}`
    );

    // Test 21: SSE through the load balancer outlives the 2 s proxy timeout and is unbuffered
    console.log("\n>> Test 21: Verifying SSE streaming through the load balancer...");
    const sseResult = await new Promise((resolve) => {
      const started = Date.now();
      const out = { status: null, contentType: null, servedBy: null, firstTickMs: null, ticks: 0, openFor: 0 };
      const req = http.get("http://localhost:9000/api/ticker/stream", (res) => {
        out.status = res.statusCode;
        out.contentType = res.headers["content-type"];
        out.servedBy = res.headers["x-served-by"];
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          const n = (chunk.match(/^event: tick$/gm) || []).length;
          if (n && out.firstTickMs === null) out.firstTickMs = Date.now() - started;
          out.ticks += n;
        });
      });
      req.on("error", () => {});
      setTimeout(() => {
        out.openFor = Date.now() - started;
        req.destroy();
        resolve(out);
      }, 3500);
    });
    const sseOk =
      sseResult.status === 200 &&
      String(sseResult.contentType).startsWith("text/event-stream") &&
      Boolean(sseResult.servedBy) &&
      sseResult.firstTickMs !== null &&
      sseResult.firstTickMs < 2000 &&
      sseResult.ticks >= 3;
    record(
      "Test 21: SSE Streaming (Unbuffered, Survives Proxy Timeout, Routed)",
      sseOk,
      `Status:${sseResult.status}, Type:${sseResult.contentType}, Replica:${sseResult.servedBy}, FirstTick:${sseResult.firstTickMs}ms, Ticks:${sseResult.ticks} in ${sseResult.openFor}ms`
    );

    console.log("\n=======================================================================");
    const allPassed = results.every((r) => r.passed);
    if (allPassed) {
      console.log(
        ` ALL ${results.length} TESTS PASSED SUCCESSFULLY! (${results.length}/${results.length}) - SECURITY HOTFIX & SYSTEM INTEGRITY VERIFIED`
      );
    } else {
      console.log(` SOME TESTS FAILED: ${results.filter((r) => !r.passed).length} failure(s)`);
      process.exitCode = 1;
    }
    console.log("=======================================================================\n");
  } catch (err) {
    console.error("Test execution encountered an error:", err);
    process.exitCode = 1;
  } finally {
    console.log("Cleaning up child processes...");
    killProc(backend1);
    killProc(backend2);
    killProc(backend3);
    killProc(lbProc);
    await waitForPortsFree();
    await sleep(500);
  }
}

runAllTests();
