# Production-Inspired Layer 7 HTTP Load Balancer in Node.js

A high-performance, modular Layer 7 HTTP Load Balancer built from scratch using Node.js, Express.js, and a Next.js 16 App Router monitoring dashboard. Features **Advanced Application-Layer Routing & Cryptographic Session Affinity (Step 4)**, a **Multi-Algorithm Routing Engine (8 Selectable Strategies)**, smooth weight interleaving, virtual-node consistent hashing, live zero-downtime hot switching, per-backend circuit breakers, safe retries, zero-downtime server draining, controlled concurrent load testing, background health monitoring, streaming reverse proxying, in-memory telemetry, SSRF defense-in-depth, internal route sandboxing, administrative API authentication, and a secure Next.js Backend-for-Frontend (BFF) architecture.

---

## 1. Project Overview

This project implements a complete, transparent Layer 7 reverse proxy and multi-algorithm load balancing architecture:
- **Advanced Application-Layer Routing & Session Affinity (Step 4)**:
  - **Path-Based Routing**: Safe prefix matching with boundary checking (e.g. `/api/users` routes to `users` group while rejecting unauthorized suffixes like `/api/users-evil`) and exact URI matching.
  - **Header-Based Routing**: Case-insensitive HTTP header matching with exact, prefix, and safe regex pattern support (e.g. routing based on `x-version: v2` or `x-tenant-tier: enterprise`).
  - **Host-Based Routing**: Domain and host-header routing with automatic port stripping (`api.example.com:9000` -> `api.example.com`) supporting exact domains and suffix matching.
  - **Target Backend Groups**: Logical named groups (`default`, `users`, `products`, `special`) with fallback chains decoupling routing rules from physical nodes and algorithm strategies.
  - **Priority Ordering & Collision Detection**: Ascending priority order (#1 highest, first-match-wins) with duplicate path and priority collision warnings, plus atomic reordering.
  - **Cryptographic Session Affinity (Sticky Sessions)**: Tamper-resistant `LB_AFFINITY` cookies signed with HMAC-SHA256 and verified using constant-time comparison (`crypto.timingSafeEqual`). Includes TTL expiration enforcement, real-time node eligibility verification (unhealthy/draining/open-circuit nodes are automatically excluded), and seamless zero-downtime fallback with fresh cookie issuance.
- **Multi-Algorithm Routing Engine (Step 1)**: Modular strategy architecture supporting eight (8) distinct algorithms:
  1. **Round Robin**: Sequential, deterministic circular distribution.
  2. **Weighted Round Robin**: Smooth Nginx-style interleaving without clustering.
  3. **Random**: Uniform stateless random selection.
  4. **Weighted Random**: Cumulative probability slice distribution.
  5. **Least Connections**: Dispatches to lowest active concurrency with Round Robin tie-breaking.
  6. **Weighted Least Connections**: Normalizes in-flight concurrency against server capacity via cross-multiplication.
  7. **IP Hash**: Deterministic 32-bit FNV-1a client IP hashing for session affinity.
  8. **Consistent Hashing**: Virtual-node hash ring (100–160 vnodes/weight) with minimal remapping ($\mathcal{O}(\log N)$ binary search lookup).
- **Runtime Hot-Switching**: Switch algorithms dynamically at runtime via dashboard or protected REST API (`POST /api/dashboard/algorithm`) without restarting the server or dropping connections.
- **Controlled Concurrent Load Testing Engine (Step 2)**: Native Node.js backend-driven HTTP benchmark generator:
  - Configurable request volumes (10, 100, 1,000, 10,000, 100,000, Custom) and concurrency limits (up to 500 in-flight workers).
  - Worker pool scheduling loop with persistent `http.Agent` socket reuse.
  - Memory-bounded ($\approx 40 \text{ KB}$) frequency histogram computing exact p50 (median), p95, and p99 latency percentiles.
  - Single-active-test lock (HTTP 409 Conflict guard against overlapping runs) and immediate atomic abort control.
  - Granular error attribution distinguishing generator-level network failures from upstream load-balancer/backend errors.
- **Reliability and Fault Tolerance (Step 3)**:
  - **Per-Backend Circuit Breakers**: Finite state machine (`CLOSED`, `OPEN`, `HALF_OPEN`) per node with configurable failure threshold (5), cool-down period (10s), and probe budgets. Fast-fails traffic immediately when tripped to prevent cascading upstream outages. Strict separation from background health check state.
  - **Safe Retries Engine**: Automatic re-dispatch to alternate eligible backends on transient connection failures (`ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`). Enforces strict RFC 7231 idempotency rules: non-idempotent methods (`POST`/`PATCH`) are only retried if failure occurred prior to TCP connection establishment (`!connected`). Never retries after response headers are sent (`headersSent`). Injects `x-retry-count` header.
  - **Zero-Downtime Server Draining**: Operators can drain servers via UI or `POST /servers/:id/drain`. Draining servers immediately reject new traffic while allowing active in-flight connections to complete naturally. Graceful server removal with `drainFirst: true`.
  - **Graceful Shutdown**: Intercepts `SIGINT`/`SIGTERM`, stops incoming traffic with 503 (`Connection: close`), pauses health checks, drains in-flight requests within a 10s deadline, and force-terminates lingering sockets.
  - **Connection Pooling & HTTP Keep-Alive**: Persistent socket pooling using tuned `http.Agent` (`keepAlive: true`, `maxSockets: 100`) and synchronized server timeouts (`keepAliveTimeout: 65s`, `headersTimeout: 66s`).
- **Server Pool & Health Checking**: Continuous heartbeat monitoring (`/health`) with automatic exclusion of dead servers and automatic recovery when they come back online.
- **Independent State**: Server health (`healthy: true/false`) and administrative state (`enabled: true/false`) are maintained separately.
- **Native HTTP Streaming Proxy**: Proxies requests and responses via Node's native `http.request` stream without buffering unlimited bodies in memory.
- **Security Hardening (Step 0)**:
  - **Internal Route Sandboxing**: Blocks public proxy access to internal backend paths (`/_simulation` and `/_*`) with POSIX path normalization and multi-round percent-decoding against directory traversal.
  - **SSRF Defense-in-Depth**: Strict IP/hostname validation on dynamic server registration (`POST` and `PUT`), blocking link-local (`169.254.0.0/16`), cloud metadata (AWS, GCP, Azure, Alibaba), and enforcing local development allowlists via DNS resolution verification without relying exclusively on regular expressions.
  - **Administrative Authentication**: Environment-based API key (`ADMIN_API_KEY`) verification using constant-time `crypto.timingSafeEqual` comparison on all mutating dashboard operations.
  - **Frontend BFF Architecture**: Next.js App Router Backend-for-Frontend (`src/app/api/[...path]`) proxies browser mutations, injecting credentials on the server side so secrets are never leaked to client bundles or URLs.
  - **Security Headers & Sanitization**: Enforces `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, 1MB request body limits, and strips sensitive tokens (`x-api-key`) and RFC 7230 §6.1 connection tokens before upstream proxying.
- **Observability & Metrics**: Real-time tracking of request counts, response latency (min, max, average), per-server distribution, active algorithm tracking, and capped recent request logs.
- **Interactive Monitoring Dashboard**: Next.js 16 App Router UI with real-time KPI cards, interactive algorithm selector & confirmation dialogs, server fleet controls, paginated request logs, behavior simulation controls, and Recharts performance analytics.

---

## 2. Architecture Diagram

```text
                                CLIENT BROWSER
                         (Next.js Dashboard Port 3000)
                                      |
                        +-------------+-------------+
                        |                           |
                        | (Client-side /api/*)      | (Public App Traffic)
                        v                           v
              +-------------------+       +-----------------------+
              |   Next.js BFF     |       |                       |
              |  Route Handler    |       |                       |
              | (Injects API Key) |       |                       |
              +-------------------+       |                       |
                        |                 |                       |
                        +--------+--------+                       |
                                 |                                |
                                 v                                v
                     +------------------------------------------------+
                     |             HTTP LOAD BALANCER                 |
                     |               localhost:9000                   |
                     +------------------------------------------------+
                     | • Security Headers & CORS Middleware           |
                     | • Internal Path Sandboxing (Blocks /_* [403])  |
                     | • Admin Auth Middleware (API Key Guard [401])   |
                     | • SSRF Validation (Allowlist & IP Ranges [400]) |
                     | • Strategy Manager (8 Selectable Algorithms)   |
                     | • Native HTTP Streaming Proxy                  |
                     | • Heartbeat Health Monitor (/health)           |
                     | • In-Memory Metrics & History                  |
                     +------------------------------------------------+
                                          |
                       +------------------+------------------+
                       | Multi-Algorithm Request Dispatch    |
                       v                  v                  v
               +---------------+  +---------------+  +---------------+
               |   Server 1    |  |   Server 2    |  |   Server 3    |
               |  server-1     |  |  server-2     |  |  server-3     |
               |  Port: 8001   |  |  Port: 8002   |  |  Port: 8003   |
               +---------------+  +---------------+  +---------------+
```

---

## 3. Project Folder Structure

```text
load-balancer/
│
├── load-balancer/                  # Layer 7 Reverse Proxy & Management Service
│   ├── src/
│   │   ├── server.js               # Service entry point & graceful shutdown
│   │   ├── app.js                  # Express setup, security headers, CORS & error handling
│   │   │
│   │   ├── config/
│   │   │   └── servers.js          # Centralized configuration source of truth
│   │   │
│   │   ├── controllers/
│   │   │   ├── dashboardController.js # REST API controllers for dashboard & algorithms
│   │   │   └── routingController.js   # REST API controller for routing rules & backend groups
│   │   │
│   │   ├── core/
│   │   │   ├── serverPool.js       # In-memory backend server registry, draining state & listeners
│   │   │   ├── circuitBreaker.js   # Per-backend 3-state (CLOSED/OPEN/HALF_OPEN) circuit breaker
│   │   │   ├── shutdownManager.js  # Graceful termination, socket tracking & in-flight drain coordinator
│   │   │   └── roundRobin.js       # Backward-compatible Round Robin adapter
│   │   │
│   │   ├── routing/                # Application-Layer Routing & Session Affinity (Step 4)
│   │   │   ├── routeRuleEngine.js         # Prioritized rule matching (path/header/host) & group resolution
│   │   │   └── sessionAffinity.js         # HMAC-SHA256 signed sticky cookies & node eligibility validation
│   │   │
│   │   ├── strategies/             # Modular Load-Balancing Strategies (Step 1)
│   │   │   ├── baseStrategy.js                    # Abstract Strategy contract
│   │   │   ├── roundRobinStrategy.js              # 1. Round Robin
│   │   │   ├── weightedRoundRobinStrategy.js      # 2. Smooth Weighted Round Robin
│   │   │   ├── randomStrategy.js                  # 3. Uniform Random
│   │   │   ├── weightedRandomStrategy.js          # 4. Weighted Random
│   │   │   ├── leastConnectionsStrategy.js        # 5. Least Connections
│   │   │   ├── weightedLeastConnectionsStrategy.js# 6. Weighted Least Connections
│   │   │   ├── ipHashStrategy.js                  # 7. IP Hash (32-bit FNV-1a)
│   │   │   ├── consistentHashStrategy.js          # 8. Consistent Hashing (Virtual Node Ring)
│   │   │   └── strategyManager.js                 # Strategy Registry & runtime hot-switcher
│   │   │
│   │   ├── proxy/
│   │   │   └── proxyHandler.js     # Native HTTP reverse proxy, keep-alive pooling & safe retry engine
│   │   │
│   │   ├── services/
│   │   │   ├── healthChecker.js    # Background interval health monitor
│   │   │   ├── metricsService.js   # Real-time metrics, retry telemetry & capped request logger
│   │   │   └── loadTestEngine.js   # Controlled concurrent HTTP load generator (Step 2)
│   │   │
│   │   ├── middleware/
│   │   │   ├── auth.js             # API key authentication middleware (401)
│   │   │   ├── securityHeaders.js  # Global HTTP hardening headers
│   │   │   ├── cors.js             # CORS middleware for browser frontend
│   │   │   └── requestLogger.js    # Console request logging middleware
│   │   │
│   │   ├── routes/
│   │   │   ├── proxyRoutes.js      # Forwarding route handler
│   │   │   └── dashboardRoutes.js  # Management & metrics REST routes
│   │   │
│   │   └── utils/
│   │       ├── pathSecurity.js     # Path normalization & internal route guard
│   │       ├── ssrfValidator.js    # SSRF protection, numeric IP & allowlist validator
│   │       └── response.js         # Uniform JSON response utilities
│   │
│   ├── .env.example                # Example environment variables
│   ├── .gitignore
│   └── package.json
│
├── backend-server/                 # Reusable Backend Server Express Application
│   ├── src/
│   │   ├── server.js               # CLI argument & env parser, listener
│   │   └── app.js                  # Reusable app with /health, /api/test, /_simulation
│   │
│   ├── .env.example
│   ├── .gitignore
│   └── package.json
│
├── frontend/                       # Next.js 16 App Router Monitoring Dashboard
│   ├── src/
│   │   ├── app/
│   │   │   ├── api/[...path]/      # Next.js BFF proxy injecting server credentials
│   │   │   │   └── route.ts
│   │   │   ├── (dashboard)/        # Dashboard route groups (overview, servers, routing, etc.)
│   │   │   │   ├── routing/        # Step 4 Routing & Session Affinity management page
│   │   │   │   │   └── page.tsx
│   │   │   │   └── layout.tsx
│   │   │   └── layout.tsx
│   │   ├── components/             # Reusable UI & Recharts visualization components
│   │   │   ├── routing/            # Step 4 Rule table, group cards, add/edit/delete modals
│   │   │   └── ...
│   │   ├── hooks/                  # Polling data synchronization hooks
│   │   ├── lib/                    # Axios instance & service modules
│   │   └── types/                  # TypeScript definitions (routing.ts, etc.)
│   ├── .env.example
│   ├── .env.local
│   └── package.json
│
├── tests/
│   ├── routingTest.js              # Step 4 Application-layer routing & sticky sessions suite (10 tests)
│   ├── reliabilityTest.js          # Step 3 Reliability & fault tolerance unit suite (11 tests)
│   ├── strategyTest.js             # Step 1 Deterministic strategy unit tests (12 tests)
│   ├── loadTestEngineTest.js       # Step 2 Load testing engine unit suite (9 tests)
│   ├── integrationTest.js          # Complete 17-test automated integration suite
│   └── verifyCors.js               # CORS preflight & endpoint verification
│
├── docs/
│   ├── STEP_4_ADVANCED_ROUTING_REPORT.md # Step 4 Routing precedence, sticky sessions & HMAC report
│   ├── STEP_3_RELIABILITY_REPORT.md# Step 3 Reliability, circuit breaker & fault tolerance report
│   ├── STEP_2_LOAD_TESTING_REPORT.md# Step 2 Controlled concurrent load testing report
│   ├── STEP_1_ALGORITHMS_REPORT.md # Step 1 Multi-algorithm load balancing report
│   ├── STEP_0_SECURITY_HOTFIX_REPORT.md # Step 0 security remediation documentation
│   └── PROJECT_AUDIT_REPORT.md     # Phases 0-8 full architecture & technical audit
│
├── README.md                       # Comprehensive system documentation
└── package.json                    # Root workspace runner
```

---

## 4. Technology Stack

- **Runtime**: Node.js (v20+ / v22 LTS tested)
- **Backend Framework**: Express.js (`^5.1.0`)
- **Frontend Framework**: Next.js 16 (App Router, Turbopack, React 19)
- **Language**: TypeScript (Frontend), JavaScript ES Modules (Backend)
- **HTTP Proxy**: Native Node.js `node:http` client streaming (`req.pipe(proxyReq)` / `backendRes.pipe(res)`)
- **Security & Crypto**: Native `node:crypto` (constant-time token comparison, SHA-256, UUIDv4), `node:net`, `node:dns`
- **Styling & Icons**: Tailwind CSS v4, Lucide React
- **Visualizations**: Recharts
- **Storage**: In-memory JavaScript data structures (zero external database dependencies)

---

## 5. Prerequisites

- [Node.js](https://nodejs.org/) version 20.0.0 or higher
- [npm](https://www.npmjs.com/) version 9.0.0 or higher
- PowerShell (Windows) or any standard shell

---

## 6. Installation & Quick Start

### 1. Install Dependencies
```powershell
# From project root:
npm install
cd backend-server && npm install && cd ..
cd load-balancer && npm install && cd ..
cd frontend && npm install && cd ..
```

### 2. Configure Environment Variables
Copy example environment files:
```powershell
cp load-balancer/.env.example load-balancer/.env
cp frontend/.env.example frontend/.env.local
```

### 3. Run the Backend Fleet
In separate terminal windows:
```powershell
# Terminal 1: Backend Server 1 (Port 8001)
npm run start:backend:1

# Terminal 2: Backend Server 2 (Port 8002)
npm run start:backend:2

# Terminal 3: Backend Server 3 (Port 8003)
npm run start:backend:3
```

### 4. Run the Load Balancer
```powershell
# Terminal 4: Load Balancer (Port 9000)
npm run start:lb
```

### 5. Run the Monitoring Dashboard
```powershell
# Terminal 5: Next.js Frontend (Port 3000)
cd frontend
npm run dev
```

Visit [`http://localhost:3000`](http://localhost:3000) to open the monitoring dashboard.

---

## 7. Environment Variables Reference

### Load Balancer (`load-balancer/.env`)
| Variable | Default Value | Description |
|---|---|---|
| `PORT` | `9000` | HTTP listening port for Load Balancer |
| `ADMIN_API_KEY` | *(Ephemeral random key)* | Secret key for administrative mutations (`POST`, `PUT`, `DELETE`) |
| `ALLOWED_BACKEND_HOSTS` | `localhost,127.0.0.1,::1` | Comma-delimited allowlist of valid backend hosts (SSRF mitigation) |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Permitted browser origins |
| `HEALTH_CHECK_INTERVAL_MS` | `5000` | Heartbeat probe frequency |
| `HEALTH_CHECK_TIMEOUT_MS` | `2000` | Heartbeat request timeout |
| `PROXY_TIMEOUT_MS` | `10000` | Hard gateway timeout for streaming requests |
| `REQUEST_HISTORY_LIMIT` | `100` | Capped in-memory ring buffer for recent requests |
| `BACKEND_SERVERS` | `server-1:localhost:8001,...` | Initial bootstrap server nodes |

### Frontend (`frontend/.env.local`)
| Variable | Default Value | Scope | Description |
|---|---|---|---|
| `LOAD_BALANCER_URL` | `http://localhost:9000/api` | Server Only | Target URL for Next.js BFF proxy |
| `ADMIN_API_KEY` | `test-admin-key` | Server Only | Injected into upstream administrative requests by BFF |
| `NEXT_PUBLIC_API_BASE_URL` | `/api` | Client & Server | Relative API path ensuring browser traffic routes through BFF |

---

## 8. Dashboard REST API Endpoints

| Method | Endpoint | Classification | Required Auth | Purpose |
|---|---|---|---|---|
| `GET` | `/api/dashboard/overview` | Telemetry | None | System status, active algorithm, active nodes, totals, avg latency |
| `GET` | `/api/dashboard/servers` | Telemetry | None | Fleet list with live health, counters, weights, simulation state |
| `GET` | `/api/dashboard/metrics` | Telemetry | None | Performance latency stats & per-server distribution |
| `GET` | `/api/dashboard/requests` | Telemetry | None | Paginated request history (`?page=1&limit=20`) |
| `GET` | `/api/dashboard/algorithm` | Telemetry | None | Active algorithm & supported algorithms specification |
| `GET` | `/api/dashboard/routes` | Configuration | None | List configured routing rules & backend group overview |
| `GET` | `/api/dashboard/routes/:id` | Configuration | None | Retrieve specific routing rule details |
| `GET` | `/api/dashboard/backend-groups` | Configuration | None | List logical backend groups and server mappings |
| `GET` | `/api/dashboard/load-tests` | Telemetry | None | Historical load test run summaries |
| `GET` | `/api/dashboard/load-tests/:id` | Telemetry | None | Live metrics, progress & percentiles for active/completed test |
| `GET` | `/api/dashboard/servers/:id/simulation` | Telemetry | None | Read-only behavior simulation state |
| `POST` | `/api/dashboard/routes` | **Administrative** | **Admin API Key** | Create new path, header, or host routing rule |
| `PUT` | `/api/dashboard/routes/:id` | **Administrative** | **Admin API Key** | Update rule criteria, target group, or affinity |
| `DELETE` | `/api/dashboard/routes/:id` | **Administrative** | **Admin API Key** | Delete routing rule |
| `POST` | `/api/dashboard/routes/reorder` | **Administrative** | **Admin API Key** | Atomically reorder rule priority sequence |
| `POST` | `/api/dashboard/backend-groups` | **Administrative** | **Admin API Key** | Create new target backend group |
| `PUT` | `/api/dashboard/backend-groups/:name` | **Administrative** | **Admin API Key** | Update backend group servers and fallback chain |
| `DELETE` | `/api/dashboard/backend-groups/:name` | **Administrative** | **Admin API Key** | Delete custom backend group (protected from default) |
| `POST` | `/api/dashboard/load-tests` | **Administrative** | **Admin API Key** | Initiate controlled concurrent load test benchmark |
| `POST` | `/api/dashboard/load-tests/:id/stop` | **Administrative** | **Admin API Key** | Immediately halt running load test |
| `POST` | `/api/dashboard/algorithm` | **Administrative** | **Admin API Key** | Runtime switch load-balancing algorithm (zero-downtime) |
| `POST` | `/api/dashboard/servers` | **Administrative** | **Admin API Key** | Dynamically register new server with SSRF checks |
| `PUT` | `/api/dashboard/servers/:id` | **Administrative** | **Admin API Key** | Update server host/port/weight/state with SSRF checks |
| `DELETE` | `/api/dashboard/servers/:id` | **Administrative** | **Admin API Key** | Remove server (guarded against active requests) |
| `POST` | `/api/dashboard/servers/:id/enable` | **Administrative** | **Admin API Key** | Manually enable backend server in rotation |
| `POST` | `/api/dashboard/servers/:id/disable` | **Administrative** | **Admin API Key** | Manually disable backend server from rotation |
| `POST` | `/api/dashboard/servers/:id/simulation` | **Administrative** | **Admin API Key** | Configure delay, failure simulation, or recovery |

---

## 9. Security Defenses & Remediations (Step 0)

1. **Internal Endpoint Sandboxing (`pathSecurity.js`)**:
   - The catch-all proxy blocks any request targeting `/_*` (such as `/_simulation`) with HTTP 403 Forbidden.
   - Prevents path traversal (`/api/../_simulation`), URL-encoding (`/%5fsimulation`), and double-slashes (`//_simulation`).
2. **SSRF Protection (`ssrfValidator.js`)**:
   - Blocks URL protocol schemes, malformed delimiters, and link-local / cloud metadata ranges (`169.254.0.0/16`, `100.100.100.200`, `fd00:ec2::254`, `fe80::/10`).
   - Uses numeric octet boundaries and validates DNS resolved IPs against allowlists.
3. **Administrative Authentication (`auth.js`)**:
   - Requires `ADMIN_API_KEY` on all mutating routes via `x-api-key`, `Authorization: Bearer <key>`, or cookie.
   - Compares hashes using `crypto.timingSafeEqual()` to prevent timing attacks.
4. **Backend-for-Frontend (BFF)**:
   - Next.js Route Handler injects `ADMIN_API_KEY` on the server side.
   - Secrets are excluded from `NEXT_PUBLIC_*` environment variables, URLs, and client bundles.
5. **Security Headers & Payload Limits**:
   - Sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`.
   - Bounded JSON payload limit: 1MB.
   - Hop-by-hop and sensitive headers (`x-api-key`) are stripped from reverse proxy streams.

---

## 10. Automated Test Suites

The test suite validates application-layer routing & sticky sessions, reliability & fault tolerance, algorithm mathematical correctness, load-generator execution, and full end-to-end system resilience:
```powershell
# Run full suite (Routing Unit + Reliability Unit + Strategy Unit + Load Engine Unit + System Integration):
npm test

# Or run components separately:
npm run test:routing     # Step 4 Application-layer routing & sticky sessions (10 tests)
npm run test:reliability # Step 3 Reliability & fault tolerance unit tests (11 tests)
npm run test:unit        # Step 1 Deterministic strategy unit tests (12 tests)
npm run test:load        # Step 2 Load test engine unit tests (9 tests)
npm run test:integration # End-to-end network integration suite (17 tests)
```

### 10.1 Application Routing & Session Affinity Unit Tests (`tests/routingTest.js` - 10/10 Passing)
- **Test 1**: Path Matching exact and safe boundary prefix evaluation (`/api/users` matches `/api/users/profile`, rejects `/api/users-evil`).
- **Test 2**: Header Matching case-insensitivity, prefix, and regex support.
- **Test 3**: Host Matching domain evaluation with automatic port stripping (`api.example.com:9000` -> `api.example.com`).
- **Test 4**: Priority Ordering guarantees first matching rule in ascending priority order (#1 highest) takes precedence.
- **Test 5**: Fallback guarantees unmatched requests route deterministically to the `default` backend group.
- **Test 6**: Session Affinity generates cryptographically secure HMAC-SHA256 signed `LB_AFFINITY` cookies and routes consistently.
- **Test 7**: Session Affinity validates signatures in constant-time and rejects tampered or expired cookies.
- **Test 8**: Session Affinity fallback gracefully selects an alternate healthy node when the assigned backend becomes unhealthy or disabled, issuing a fresh cookie with zero dropped requests.
- **Test 9**: Security and validation reject malformed rules, missing criteria, and path traversal tokens.
- **Test 10**: Backend Groups management validates group creation, updates, and protected deletion rules.

### 10.2 Reliability & Fault Tolerance Unit Tests (`tests/reliabilityTest.js` - 11/11 Passing)
- **Test 1**: Circuit Breaker initial state is `CLOSED` and permits normal traffic.
- **Test 2**: Circuit Breaker transitions `CLOSED -> OPEN` after 5 consecutive failures.
- **Test 3**: Safe Retry Policy strictly forbids retrying once response headers have begun sending (`headersSent === true`).
- **Test 4**: Safe Retry Policy permits retrying pre-connect failures (`!connected`) across all HTTP verbs including `POST`.
- **Test 5**: Safe Retry Policy permits retrying in-flight transmission failures for idempotent methods (`GET`), but forbids `POST`.
- **Test 6**: Server Draining immediately excludes node from receiving new traffic.
- **Test 7**: Server Draining allows active in-flight requests to complete before deferred removal (`drainFirst: true`).
- **Test 8**: Circuit Breaker cool-down period transitions `OPEN -> HALF_OPEN` and resets to `CLOSED` after 2 consecutive recovery successes.
- **Test 9**: Circuit Breaker immediately re-trips `HALF_OPEN -> OPEN` upon any probe failure.
- **Test 10**: Graceful Shutdown drains in-flight requests cleanly within deadline and terminates lingering sockets.
- **Test 11**: Algorithm compatibility: Draining and `OPEN` circuit servers are strictly excluded across all 8 load balancing algorithms.

### 10.3 Deterministic Strategy Unit Tests (`tests/strategyTest.js` - 12/12 Passing)
- **Test 1**: Round Robin deterministic sequential modulo distribution.
- **Test 2**: Round Robin empty pool handling (`null`).
- **Test 3**: Weighted Round Robin exact ratio & smooth interleaving (Weights 4:2:1 produces A, B, A, C, A, B, A).
- **Test 4**: Weighted Round Robin dynamic weight update readjustment.
- **Test 5**: Random selection validity within eligible pool.
- **Test 6**: Weighted Random probabilistic convergence matching weight ratios (1:3:6).
- **Test 7**: Least Connections lowest concurrency selection with Round Robin tie-breaking.
- **Test 8**: Weighted Least Connections lowest active/weight ratio via cross-multiplication.
- **Test 9**: IP Hash deterministic 32-bit FNV-1a client IP routing & IPv4-mapped IPv6 normalization.
- **Test 10**: Consistent Hashing minimal redistribution on virtual node ring upon backend addition.
- **Test 11**: Unhealthy and disabled server exclusion across all 8 algorithms.
- **Test 12**: Strategy Manager runtime switching, listing, and unsupported algorithm rejection.

### 10.4 Load Test Engine Unit Tests (`tests/loadTestEngineTest.js` - 9/9 Passing)
- **Test 1**: 10 Requests execution & baseline metrics aggregation.
- **Test 2**: 100 Requests concurrent execution & backend distribution tracking.
- **Test 3**: Rejection of invalid request volumes (0, negative, NaN, >100,000).
- **Test 4**: Rejection of invalid concurrency (0, >500), bad HTTP methods, and internal target paths.
- **Test 5**: Stop & cancellation behavior (immediate worker halt, remaining request tracking, "stopped" status).
- **Test 6**: Request socket timeout detection and error breakdown recording.
- **Test 7**: Backend failure resilience (500 errors captured in status distribution without crashing generator).
- **Test 8**: Single-active-test lock (409 Conflict protection against overlapping executions).
- **Test 9**: Memory bounds verification (constant ~40KB histogram and exact p50/p95/p99 derivation).

### 10.5 System Integration Test Suite (`tests/integrationTest.js` - 17/17 Passing)
- **Test 1**: Backend startup & direct `/health` contract (8001, 8002, 8003).
- **Test 2**: Load Balancer startup on port 9000 & CORS preflight validation.
- **Test 3**: Deterministic Round Robin sequential request distribution.
- **Test 4**: Automatic unhealthy server exclusion upon node failure.
- **Test 5**: Automatic node recovery and pool re-entry upon revival.
- **Test 6**: Manual server disable via authenticated management API.
- **Test 7**: Manual server enable via authenticated management API.
- **Test 8**: Reverse proxy streaming for all HTTP verbs (GET, POST, PUT, DELETE), headers, and status codes.
- **Test 9**: Error handling (400 Bad Request, 404 Not Found, 503 No Backends, 504 Gateway Timeout).
- **Test 10**: Telemetry polling isolation, pagination bounds, and server-side filtering.
- **Test 11**: Dynamic server pool management (Add 201, DupId 409, DupPort 409, BadPort 400, Update 200, Delete 200).
- **Test 12**: Server behavior simulation (artificial delays, simulated failure detection, and automatic recovery).
- **Test 13**: Security Hotfix Suite (Path traversal, encoded `/_*`, SSRF, API auth, public proxy preservation).
- **Test 14**: Multi-Algorithm Engine & Runtime Switching (`GET/POST /algorithm`, auth 401, validation 400, live hot-switching to WRR, IP Hash consistency, Consistent Hashing).
- **Test 15**: Controlled Concurrent Load Testing Engine (`POST /load-tests` auth 401, validation 400, 20 requests execution 201, overlapping lock 409, cancellation stop 200, history log 200).
- **Test 16**: Reliability & Fault Tolerance Integration (Auth protection on `/drain`, `/undrain`, `/circuit-breaker/reset`, draining traffic exclusion, safe retry on dead server with `x-retry-count: 1`, overview retry metrics tracking, circuit breaker manual reset API).
- **Test 17**: Advanced HTTP Routing & Session Affinity (Auth protection on `/routes` & `/backend-groups`, path-based routing `/api/users` -> `users` group, header-based routing `x-tenant-tier: enterprise` -> `special` group, cryptographic HMAC-SHA256 sticky session persistence, tampering rejection guard, and disabled backend zero-downtime fallback).

---

## 11. Learning & Audit Reports

- [`docs/STEP_4_ADVANCED_ROUTING_REPORT.md`](docs/STEP_4_ADVANCED_ROUTING_REPORT.md): Application-layer routing decision engine, path/header/host matching, HMAC-SHA256 cookie security architecture, timing-safe verification, fallback lifecycle, and trade-offs.
- [`docs/STEP_3_RELIABILITY_REPORT.md`](docs/STEP_3_RELIABILITY_REPORT.md): Circuit breaker state machines, safe retry decision policies, server draining lifecycle, graceful shutdown orchestration, and connection pooling.
- [`docs/STEP_2_LOAD_TESTING_REPORT.md`](docs/STEP_2_LOAD_TESTING_REPORT.md): Concurrency model, worker loop scheduling, why browser-side generation is unsuitable, latency percentiles derivation, and load-generator limitations.
- [`docs/STEP_1_ALGORITHMS_REPORT.md`](docs/STEP_1_ALGORITHMS_REPORT.md): Comprehensive mechanics, trade-offs, time/space complexity analysis, and workload fit for all 8 algorithms.
- [`docs/STEP_0_SECURITY_HOTFIX_REPORT.md`](docs/STEP_0_SECURITY_HOTFIX_REPORT.md): Technical report on security vulnerability remediations and authentication.
- [`docs/PROJECT_AUDIT_REPORT.md`](docs/PROJECT_AUDIT_REPORT.md): Initial comprehensive architecture audit report across Phases 0–8.

---

## 12. Known Limitations & Roadmap

- **Distributed State Synchronization**: In-memory circuit breaker and draining states are maintained per Node.js process. In a multi-instance or clustered deployment, states can be backed by Redis or an etcd cluster.
- **Real-Time Streaming**: Upgrade 3-second polling to Server-Sent Events (SSE) or WebSockets.
- **TLS/HTTPS Termination**: Operates as an HTTP/1.1 Layer 7 balancer; SSL termination should precede the balancer in public internet deployments.

---
*Documentation updated following completion of Step 4 Advanced HTTP Routing and Session Affinity.*
