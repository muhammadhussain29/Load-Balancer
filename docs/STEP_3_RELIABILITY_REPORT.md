# Step 3 — Reliability and Fault Tolerance Report

**Project:** Node.js Layer 7 HTTP Load Balancer & Real-Time Monitoring Dashboard  
**Phase:** Step 3 — Reliability and Fault Tolerance  
**Date:** November 19, 2026  
**Status:** COMPLETE & VERIFIED  

---

## 1. Executive Summary

In Step 3, enterprise-grade **Reliability and Fault Tolerance** mechanisms were integrated into the Node.js Layer 7 HTTP Reverse Proxy. This update hardens the load balancer against cascading node outages, transient network hiccups, abrupt server terminations, and socket exhaustion without adding external proxy packages or breaking the existing 8 load-balancing algorithms.

### Key Highlights:
1. **Per-Backend Circuit Breakers**:
   - Implemented a discrete state machine (`CLOSED`, `OPEN`, `HALF_OPEN`) per backend server instance.
   - Real-time proxy failures (connection drops, 502/503 responses, timeouts) trip the breaker to `OPEN` once the consecutive failure threshold (default: 5) is reached.
   - In `OPEN` state, all incoming proxy requests fast-fail immediately without allocating upstream sockets or adding latency.
   - After a cool-down window (default: 10,000ms), transitions to `HALF_OPEN` to permit a limited probe budget. If probes succeed (threshold: 2), the breaker resets to `CLOSED`; if any probe fails, it re-trips to `OPEN`.
   - **Health-Check Separation**: Physical heartbeat vitality (`healthy: boolean` checked every 5s) remains strictly decoupled from runtime proxy request reliability (`circuitBreaker: CircuitBreaker`).
2. **Safe Retries Engine**:
   - Transparently catches eligible transient connection errors (`ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `EHOSTUNREACH`, `EPIPE`) and re-dispatches to an alternate eligible backend.
   - **Idempotency Guard**: Strictly obeys RFC 7231 / RFC 7230 idempotency. Idempotent requests (`GET`, `HEAD`, `PUT`, `DELETE`, `OPTIONS`) can retry safe network timeouts and disconnections. Non-idempotent requests (`POST`, `PATCH`) are **only** retried if the error occurred **prior to TCP handshake completion** (`!connected`); if connection was established, retries are forbidden to prevent duplicate upstream mutations.
   - **Headers-Sent Guard**: Never retries once response streaming has commenced (`res.headersSent === true`).
   - Respects an overall proxy timeout budget (10,000ms) and retry limit (default: 2), logging attempts in `x-retry-count` response headers and telemetry counters.
3. **Server Draining (Zero-Downtime Maintenance)**:
   - Operators can place any backend into a `draining: true` state via dashboard UI or `POST /api/dashboard/servers/:id/drain`.
   - Draining servers are immediately excluded from receiving new client requests while current in-flight connections complete unhindered.
   - Deletion supports graceful removal (`drainFirst: true`), deferring node pruning until active requests drop to zero.
   - Draining state can be cancelled at any time via `POST /api/dashboard/servers/:id/undrain`.
4. **Graceful Shutdown Lifecycle**:
   - Intercepts `SIGINT` and `SIGTERM` signals via `ShutdownManager`.
   - Halts ingestion of new client traffic with HTTP 503 (`Connection: close`).
   - Immediately pauses periodic health-check timers to prevent background churn.
   - Tracks active in-flight requests and open sockets, permitting in-flight requests to complete within a configurable deadline (default: 10,000ms).
   - Forcefully closes lingering sockets upon deadline expiry and releases event listeners.
5. **Connection Management & Native HTTP Pooling**:
   - High-throughput keep-alive socket reuse using tuned `http.Agent({ keepAlive: true, keepAliveMsecs: 1000, maxSockets: 100, maxFreeSockets: 20 })`.
   - Configured Node.js HTTP server timeouts (`keepAliveTimeout: 65000ms`, `headersTimeout: 66000ms`, `requestTimeout: 30000ms`) to eliminate upstream race conditions and socket leaks.
6. **Frontend Dashboards & Controls**:
   - Server Fleet Table upgraded with real-time Circuit Breaker state badges (`CLOSED`, `HALF_OPEN`, `OPEN`), Draining indicators, and active in-flight request counters.
   - Administrative actions include manual "Drain" / "Undrain" toggles, "Reset CB" overrides, and a "Gracefully drain first" option in the server deletion dialog.
   - Overview page features a dedicated **Safe Retries** KPI and proactive alert banners when any backend circuits trip.

---

## 2. Circuit Breaker Architecture

### 2.1 State Machine

Each backend node maintains its own independent `CircuitBreaker` instance. The state machine transitions according to real upstream dispatch outcomes:

```mermaid
stateDiagram-v2
    [*] --> CLOSED

    CLOSED --> OPEN : consecutiveFailures >= failureThreshold (5)
    note right of CLOSED
        Normal operating state.
        All requests forwarded to backend.
        Failure count resets on any success.
    end note

    OPEN --> HALF_OPEN : openDurationMs elapsed (10,000ms)
    note right of OPEN
        Tripped state. Fast-fails immediately.
        Excludes server from load-balancing strategies.
        No upstream sockets opened.
    end note

    HALF_OPEN --> CLOSED : consecutiveSuccesses >= recoverySuccessThreshold (2)
    HALF_OPEN --> OPEN : Any probe failure or probe limit exceeded
    note right of HALF_OPEN
        Testing recovery.
        Allows up to halfOpenProbeLimit (2) trial requests.
        Success restores CLOSED; failure re-trips to OPEN.
    end note
```

### 2.2 Circuit Breaker vs. Health-Check Separation

A critical design requirement is maintaining a strict distinction between **Health Checks** and **Circuit Breakers**:

| Attribute | Periodic Health Checker | Runtime Circuit Breaker |
| :--- | :--- | :--- |
| **Trigger Mechanism** | Periodic background timer (every 5,000ms) | Live client proxy requests in real time |
| **Endpoint Probed** | Lightweight `/health` route | Actual requested endpoints (e.g., `/api/data`, `POST /submit`) |
| **Failure Detection** | Process crash, port closed, `/health` != 200 | Upstream timeouts, 502 Bad Gateway, 503 Unavailable, dropped connections |
| **Latency Impact** | Zero client latency; runs asynchronously | Prevents cascading client timeouts by fast-failing dead backends in 0ms |
| **Recovery Mechanism** | Resets `healthy = true` after 2 consecutive 200s | Enters `HALF_OPEN` after 10s cool-down, recovers upon 2 live successes |

---

## 3. Safe Retries Engine

### 3.1 Retry Decision Matrix

When an upstream dispatch fails, the proxy evaluates the `isRetryableError` ruleset before attempting another backend:

```mermaid
flowchart TD
    Err[Upstream Dispatch Failure] --> Check1{res.headersSent?}
    Check1 -- Yes --> NoRetry1[DO NOT RETRY<br/>Client already received partial data]
    Check1 -- No --> Check2{Is Network/Connection Error?<br/>ECONNREFUSED, ECONNRESET, ETIMEDOUT}
    Check2 -- No --> Check3{Is Upstream 502 / 503 / 504?}
    Check3 -- No --> NoRetry2[DO NOT RETRY<br/>Standard 4xx/5xx application error]
    Check3 -- Yes --> CheckIdempotent
    Check2 -- Yes --> CheckConnected{TCP Connected?}
    CheckConnected -- No (!connected) --> SafeRetry[SAFE TO RETRY<br/>Upstream never received bytes]
    CheckConnected -- Yes (connected) --> CheckIdempotent{Is HTTP Method Idempotent?<br/>GET, HEAD, PUT, DELETE, OPTIONS}
    CheckIdempotent -- Yes --> SafeRetry
    CheckIdempotent -- No (POST / PATCH) --> NoRetry3[DO NOT RETRY<br/>Risk of duplicate upstream mutation]
    SafeRetry --> CheckBudget{attempt < maxRetries &&<br/>elapsed < timeoutBudget}
    CheckBudget -- Yes --> DispatchNext[Select Alternate Eligible Backend<br/>Exclude failed server ID]
    CheckBudget -- No --> Return502[Return 502 Bad Gateway]
```

### 3.2 Exact Policy Rules

1. **Headers Sent Guard**: If Node.js has sent HTTP response headers to the client (`res.headersSent === true`), retrying is permanently disallowed. Any retry would corrupt the HTTP wire framing.
2. **Pre-Connect Failures (`!connected`)**: If a socket error (`ECONNREFUSED`, `ENOTFOUND`, `EHOSTUNREACH`) occurs before the TCP three-way handshake completes, the upstream server never received the request. Therefore, retrying is safe for **all HTTP methods**, including `POST` and `PATCH`.
3. **In-Flight Failures (`connected === true`)**: If the socket disconnects or times out after connection, data transmission already began. Upstream execution is uncertain. Therefore:
   - **Idempotent methods** (`GET`, `HEAD`, `PUT`, `DELETE`, `OPTIONS`) are safe to retry on an alternate backend.
   - **Non-idempotent methods** (`POST`, `PATCH`) are **rejected from retrying** to avoid executing payments, database inserts, or mutations twice.
4. **Alternate Backend Rotation**: Retries pass `excludeServerIds: [failedServerId]` to the load-balancing strategy manager. All 8 algorithms select an alternate eligible backend rather than repeating the same failed instance.
5. **Payload Re-streaming**: Upstream request payloads are buffered up to a safe 1MB memory ceiling. On pre-connect retries, the buffered body is piped to the new backend.
6. **Telemetry Injection**: Responses that succeeded on retry include the `x-retry-count: <count>` header, and the global `total_retries` metric increments.

---

## 4. Server Draining & Zero-Downtime Maintenance

### 4.1 Server Draining Lifecycle

Server draining enables zero-downtime maintenance, rolling upgrades, and graceful decommissioning.

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Operator / UI
    participant API as Management API (:9000)
    participant Pool as ServerPool
    participant Proxy as Reverse Proxy
    participant S1 as Backend S1 (Port 8001)

    Admin->>API: POST /api/dashboard/servers/s1/drain
    API->>Pool: drainServer("s1")
    Pool->>Pool: Set s1.draining = true
    Note over Pool,Proxy: New requests exclude s1 immediately
    loop In-Flight Requests
        Proxy->>S1: Existing requests continue processing
        S1-->>Proxy: Responses stream back to client
        Proxy->>Pool: decrementActiveRequests("s1")
    end
    Note over Pool: activeRequests reaches 0
    alt Manual Maintenance Completed
        Admin->>API: POST /api/dashboard/servers/s1/undrain
        API->>Pool: undrainServer("s1")
        Note over Pool: s1 restored to normal rotation
    else Removal with drainFirst
        Admin->>API: DELETE /api/dashboard/servers/s1?drainFirst=true
        Pool->>Pool: Set s1.pendingRemoval = true
        Note over Pool: When activeRequests == 0, auto-splices s1 from pool
    end
```

### 4.2 Rules and Guarantees
- **New Traffic Rejection**: When `draining: true`, `pool.getEligibleServers()` immediately omits the server across all 8 algorithms.
- **In-Flight Preservation**: Active sockets and streams are never forcefully aborted. Requests in progress finish naturally.
- **Draining Cancellation**: If an operator cancels maintenance via `undrainServer()`, the server immediately returns to rotation if healthy and enabled.
- **Active Request Guard on Delete**: Calling `DELETE /servers/:id` without `drainFirst` on a server with `activeRequests > 0` returns HTTP 409 Conflict with code `ACTIVE_REQUESTS`.

---

## 5. Graceful Shutdown Lifecycle

### 5.1 Shutdown Sequence

On receiving `SIGINT` (Ctrl+C) or `SIGTERM` (container stop signal), `ShutdownManager` coordinates an ordered termination:

```mermaid
flowchart TD
    Signal[SIGINT / SIGTERM received] --> Step1[Set isShuttingDown = true]
    Step1 --> Step2[Reject new incoming requests with HTTP 503<br/>Connection: close]
    Step2 --> Step3[Stop Health Checker background timer]
    Step3 --> Step4[Close HTTP Server listener<br/>server.close]
    Step4 --> Step5{Are inFlightRequests == 0?}
    Step5 -- Yes --> Step7[Clean Shutdown: Exit 0]
    Step5 -- No --> Step6{Has deadlineMs elapsed?<br/>Default: 10,000ms}
    Step6 -- No (Waiting) --> Step5
    Step6 -- Yes (Timeout) --> ForceClose[Force-destroy lingering tracked sockets]
    ForceClose --> Step7
```

### 5.2 Sockets & Timers Management
- **In-Flight Request Counter**: Incremented when a request enters `proxyHandler` and decremented in `res.on("finish")` / `res.on("close")`.
- **Active Socket Tracking**: The HTTP server tracks all open client connections using a `Set<net.Socket>`.
- **Forced Deadline**: If slow clients or long-lived requests linger past `shutdown.deadlineMs` (10,000ms), all remaining sockets are destroyed via `socket.destroy()`.

---

## 6. Connection Management & Native HTTP Pooling

To maximize throughput and prevent socket exhaustion without third-party proxy libraries:
- **`http.Agent` Tuning**:
  - `keepAlive: true`: Enables persistent TCP connection reuse across upstream proxy dispatches.
  - `keepAliveMsecs: 1000`: Sends TCP keep-alive probes after 1s of idle connection.
  - `maxSockets: 100`: Maximum concurrent sockets per host:port origin, preventing OS file descriptor starvation.
  - `maxFreeSockets: 20`: Maximum idle sockets kept open in the free pool.
  - `timeout: 10000`: Upstream socket inactivity timeout.
- **Server Timeout Synchronization**:
  - `server.keepAliveTimeout = 65000`: Configured higher than standard reverse proxies / cloud load balancers (e.g. AWS ALB 60s) to eliminate connection reset race conditions.
  - `server.headersTimeout = 66000`: Must exceed `keepAliveTimeout` to comply with Node.js HTTP specifications.
  - `server.requestTimeout = 30000`: Bounded total time to receive full client request headers and body.

---

## 7. Frontend Integration & Operations

### 7.1 Server Fleet Management (`/servers`)
- **Circuit Breaker Status Badge**:
  - `CLOSED`: Green badge indicating healthy, normal operation.
  - `HALF_OPEN`: Amber pulsing badge indicating trial recovery probe in progress.
  - `OPEN`: Red badge indicating tripped circuit due to repeated failures.
- **Manual Circuit Reset**: One-click "Reset CB" action button to immediately restore an `OPEN` circuit to `CLOSED`.
- **Draining Controls**: Real-time "Drain" and "Undrain" buttons on each row.
- **Fleet Summary KPI Cards**: 6-card summary tracking Total Configured, In Rotation, Draining Nodes, Tripped Circuits, Unhealthy Nodes, and Disabled Nodes.
- **Graceful Deletion Dialog**: When removing a node with active requests, provides a "Gracefully drain first" checkbox to defer removal until all active connections complete.

### 7.2 Main Dashboard Overview (`/dashboard`)
- **Reliability Alert Banners**: Top-level alert dynamically renders whenever any backend node trips into `OPEN` or enters `DRAINING`.
- **Safe Retries KPI**: Displays total automated alternate dispatches alongside Total Requests, Successful, Failed, Active Nodes, Avg Latency, and Success Rate.

---

## 8. Verification & Test Inventory

All four test suites pass completely (100% success rate):

```
=======================================================================
 TEST EXECUTION SUMMARY (STEP 3 COMPLETE)
=======================================================================
 Suite 1: Reliability & Fault Tolerance (tests/reliabilityTest.js)
   - 11 of 11 Unit Tests PASSED (Circuit Breaker, Retries, Draining, Shutdown)
 Suite 2: Deterministic Strategies (tests/strategyTest.js)
   - 12 of 12 Strategy Unit Tests PASSED (All 8 algorithms + exclusions)
 Suite 3: Load Testing Engine (tests/loadTestEngineTest.js)
   - 9 of 9 Load Engine Tests PASSED (Concurrency, percentiles, cancellation)
 Suite 4: System Integration (tests/integrationTest.js)
   - 16 of 16 End-to-End Live Integration Tests PASSED
 Total: 48 / 48 Tests Passed (100%)
 Next.js Frontend Production Build: SUCCESS (Turbopack, Zero Type Errors)
=======================================================================
```

### Detailed Breakdown of Step 3 Reliability Unit Tests (`tests/reliabilityTest.js`):
1. `Circuit Breaker: Initial state is CLOSED and allows traffic` — Verified.
2. `Circuit Breaker: CLOSED -> OPEN after consecutive failure threshold` — Verified.
3. `Circuit Breaker: OPEN -> HALF_OPEN after cool-down, recovers on consecutive successes` — Verified.
4. `Circuit Breaker: HALF_OPEN probe failure immediately re-trips to OPEN` — Verified.
5. `Safe Retry Policy: Never retry after response headers are sent` — Verified.
6. `Safe Retry Policy: Pre-connect failures (!connected) are safe for all methods` — Verified.
7. `Safe Retry Policy: In-flight transmission failure is safe for idempotent methods, unsafe for POST` — Verified.
8. `Server Draining: Draining server is excluded from receiving new requests` — Verified.
9. `Server Draining: Removal with drainFirst waits for active requests to reach 0` — Verified.
10. `Graceful Shutdown: Drains in-flight requests cleanly within deadline` — Verified.
11. `Algorithm Compatibility: Draining & OPEN circuit servers are excluded by all strategies` — Verified across Round Robin, Weighted Round Robin, Least Connections, IP Hash, and Consistent Hashing.

### Detailed Breakdown of Live Integration Test 16 (`tests/integrationTest.js`):
- `16.1 Auth Protection`: Verified HTTP 401 on `/drain`, `/undrain`, and `/circuit-breaker/reset` without valid admin credentials.
- `16.2 Server Draining`: Marked `server-3` draining; verified 6 consecutive proxy requests strictly avoided `server-3`. Restored via `/undrain`.
- `16.3 Safe Retries`: Stopped `server-2`; sent traffic; verified proxy caught `ECONNREFUSED` and transparently retried on alternate server with `x-retry-count: 1` and HTTP 200. Verified `total_retries >= 1` in `/api/dashboard/overview`.
- `16.4 Circuit Breaker Reset API`: Verified `POST /servers/server-2/circuit-breaker/reset` successfully restores state to `CLOSED`.

---

## 9. Production Limitations & Design Tradeoffs

1. **In-Memory Circuit Breaker State**:
   - *Design*: Circuit states and counters are maintained in process memory for near-zero latency.
   - *Limitation*: In a multi-process load balancer cluster (e.g. Node.js cluster or multi-instance container deployment), each load balancer maintains its own circuit state. For distributed synchronization, a shared Redis store could be used in future steps.
2. **Pre-Connect Body Buffering**:
   - *Design*: To enable pre-connect retries on connection failures, request bodies are buffered up to 1MB.
   - *Limitation*: Streaming payloads larger than 1MB (e.g. multi-gigabyte video uploads) bypass body buffering and cannot be retried if the connection drops.
3. **Half-Open Concurrency Limit**:
   - *Design*: In `HALF_OPEN` state, a strict probe limit (default: 2) prevents overwhelming a recovering backend.
   - *Tradeoff*: Any excess concurrent requests during the trial window receive an immediate 503 rather than waiting, prioritizing fast fail-over.
