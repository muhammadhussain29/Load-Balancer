# Nexus Load Balancer: Current-State Audit & Phased Execution Plan

**Date:** 2026-12-19
**Scope:** Whole repository: `load-balancer/` (L7 proxy and control API), `backend-server/` (upstream test backend), `frontend/` (Next.js dashboard), `tests/`, `docs/`
**Purpose:**
1. Record what the project does today, checked by running it.
2. List bugs and gaps, each with a file and line reference.
3. Lay out a phased plan for Docker, a real backend with a database and many APIs, Redis, and a frontend redesign, toward a portfolio-ready project.

> **About the older reports.** `PROJECT_COMPLETE_TECHNICAL_AUDIT.md` (root) and `docs/PROJECT_AUDIT_REPORT.md` each propose a roadmap ("Phase 5–7": push streaming, persistence, containers). **This document replaces those roadmaps.** The phase numbers below start over at Phase 0. Keep the old reports as history, but follow this plan.

---

## 1. Executive Summary

**The load balancer core is strong; the rest of the system is a demo shell around it.**

**Strengths**
- The L7 proxy is solid: 8 hot-swappable algorithms, circuit breakers, safe retries, draining, graceful shutdown, path/header/host routing, HMAC sticky sessions, SSRF guarding, and a built-in load-test engine.
- All 59 automated tests pass.

**What makes it look like a demo rather than a real system**

| Area | Today | Why it reads as a demo |
|---|---|---|
| Backend | One Express app (`backend-server/src/app.js`, 173 lines) with **one real endpoint** (`/api/test`) and a catch-all echo | No domain, no data, nothing to load-balance that "means" anything |
| Persistence | **None.** All state lives in process memory: servers, rules, algorithm choice, metrics, request log, load-test history. | A restart wipes everything |
| Infra | No Docker, no compose. Starting the system takes 5 terminals, by hand. | Reviewers can't run it in one command |
| Cache/queue | None | No Redis story |
| Frontend | Functional but dense: 855-line pages, no design system, hardcoded status text, 3-second polling | "Congested", looks like an admin template |
| Ops | No git repo, no CI, no logging/metrics export | Hard to show the engineering process |

**Overall:** about 70% of a strong portfolio project.
- The hard, impressive part (the proxy engine) is done.
- The missing 30% is what reviewers notice first: `docker compose up`, a believable app behind the balancer, persistent data, Redis, and a polished UI.

---

## 2. What Exists Today (Inventory)

### 2.1 Topology

```text
Browser ──► Next.js dashboard :3000 ──(BFF /api/[...path], injects admin key)──► LB control API :9000/api/dashboard/*
Client  ──────────────────────────────────────────────────────────────────────► LB proxy :9000/*  ──► backend-server :8001/:8002/:8003
```

### 2.2 `load-balancer/` (Node 22, Express 5, ESM, no other deps)

| Module | Responsibility | Notes |
|---|---|---|
| `proxy/proxyHandler.js` | Native `http.request` streaming proxy | Keep-alive agent, retries, deadline, X-Forwarded-*, request IDs |
| `strategies/*` (8 + manager) | RR, Weighted RR (smooth), Random, Weighted Random, Least Conn, Weighted LC, IP Hash (FNV-1a), Consistent Hash (vnodes) | Hot-swap at runtime |
| `core/serverPool.js` | Backend registry and state (healthy / enabled / draining / CB) | In-memory singleton |
| `core/circuitBreaker.js` | CLOSED/OPEN/HALF_OPEN per backend | **Has a probe-leak bug (§4.1 B1)** |
| `core/shutdownManager.js` | SIGINT/SIGTERM drain, socket tracking | Good |
| `routing/routeRuleEngine.js` | Path / header / host rules, priority, backend groups with fallback | Seeds demo rules for `/api/users`, `/api/products`, `x-version: v2`, host-based |
| `routing/sessionAffinity.js` | HMAC-SHA256 signed `LB_AFFINITY` cookie, TTL | Secret = `AFFINITY_SECRET` → admin key → random (§4.2 S3) |
| `services/healthChecker.js` | Polls `/health` every 5 s | Single probe flips state (§4.1 B5) |
| `services/metricsService.js` | Counters, 30×5 s time buckets, 100-entry request ring | Hardcoded `server_1..3` series (§4.1 B3) |
| `services/loadTestEngine.js` | Worker-pool HTTP load generator, p50/p95/p99 histogram | Last 20 tests kept in memory |
| `middleware/*`, `utils/*` | Admin API-key auth (timing-safe), CORS, security headers, SSRF validator, internal-path guard | Good hygiene |

**Control API:** about 30 endpoints under `/api/dashboard/*`.
- GET routes are public.
- Mutating routes require `x-api-key`.

### 2.3 `backend-server/`
- Endpoints: `GET /health`, `ALL /api/test` (echo, with `?status=` and `?delay=`), `GET|POST /_simulation` (delay and failure injection), and a catch-all echo.
- No database, no domain models, no validation, no logging, no Dockerfile.

### 2.4 `frontend/` (Next.js 16.4 App Router, React 19.3, Tailwind 4, Recharts 3, axios, lucide)
- **Pages:** Overview, Servers, Routing, Algorithms, Load Testing, Analytics, Requests Log.
- **Data:** custom hooks poll every 3 s with `setInterval`.
- **BFF:** `app/api/[...path]/route.ts` proxies to the LB and adds the admin key on the server side.

### 2.5 Tests (`tests/`, plain Node scripts, no framework)
- Unit tests for routing, reliability, strategies, and the load engine.
- One 1,497-line integration test that spawns real processes.

---

## 3. Verification Results (run during this audit)

During this audit I ran `npm ci` in `load-balancer/`, `backend-server/` and `frontend/`, so `node_modules/` now exist in all three. `next build` also created `frontend/.next/`. I changed no source files.

| Check | Command | Result |
|---|---|---|
| Routing unit | `node tests/routingTest.js` | ✅ 10/10 |
| Reliability unit | `node tests/reliabilityTest.js` | ✅ 11/11 |
| Strategy unit | `node tests/strategyTest.js` | ✅ 12/12 |
| Load engine unit | `node tests/loadTestEngineTest.js` | ✅ 9/9 |
| Integration (real processes) | `node tests/integrationTest.js` | ✅ 17/17 |
| Frontend typecheck | `npx tsc --noEmit` | ✅ 0 errors |
| Frontend lint | `npx eslint src` | ❌ **19 problems (11 errors, 8 warnings)** |
| Frontend build | `npx next build` | ✅ Builds; 9 static routes + 1 dynamic (BFF) |
| Bug reproduction | Script against `ServerPool` (see B1) | ❌ Reproduced: breaker stuck in HALF_OPEN |

**Lint errors by type**
- `react-hooks/set-state-in-effect` ×4:
  - `algorithms/page.tsx:131`
  - `load-testing/page.tsx:72`
  - `routing/page.tsx:67`
  - `AddEditRuleModal.tsx:57`
- `no-explicit-any` ×5: `routing/page.tsx:53,112,130,146,167`
- `no-unescaped-entities` ×2: `DeleteRuleDialog.tsx:56`
- Warnings: 8 unused imports, mostly in `load-testing/page.tsx`

---

## 4. Findings

Severity: **High** = wrong behaviour or a demo blocker · **Med** = misleading or fragile · **Low** = polish.

### 4.1 Correctness bugs

| ID | Sev | Finding | Location |
|---|---|---|---|
| **B1** | **High** | **Circuit breaker can get stuck in HALF_OPEN forever.** `allowRequest()` has side effects: it moves OPEN→HALF_OPEN and uses up a probe slot. But it is called from `getEligibleServers()`, which runs for read-only reasons: dashboard overview polling (`metricsService.js:198`), group filtering before a strategy picks a server (`routeRuleEngine.js:799`), and the retry "is there an alternate?" check (`proxyHandler.js:421`). If a probe slot is used but no request goes out, `recordSuccess/Failure` never runs, so the slot is never freed. The server stays excluded until someone resets it manually. **Reproduced.** | `core/circuitBreaker.js` `allowRequest()`, `core/serverPool.js` `getEligibleServers()` |
| **B2** | High | **5xx responses count as a circuit-breaker success.** `recordSuccess()` runs for any response from the backend. A backend returning 500 on every request never trips its breaker; only connection errors do. | `proxy/proxyHandler.js:315-317` |
| **B3** | Med | **Time-series hardcodes `server_1`, `server_2`, `server_3`.** Servers added from the dashboard never appear in throughput charts. | `services/metricsService.js:319-321` |
| **B4** | Med | **A retry can send a truncated body.** Only the first 1 MB of a request body is buffered; later chunks are dropped silently. A retry after the body has finished sends only the buffered part. | `proxy/proxyHandler.js:182-187`, `468-479` |
| **B5** | Med | **Health checks have no rise/fall thresholds.** One failed probe marks a server unhealthy, and one success marks it healthy, which causes flapping. `consecutiveFailures/Successes` are tracked but never used. | `services/healthChecker.js`, `core/serverPool.js:405-412` |
| **B6** | Low | `config.retry.retryableStatusCodes` (`[502,503]`) is defined but never read, so upstream 502/503 responses are never retried. | `config/servers.js:108` |
| **B7** | Low | A `req.on("aborted")` listener is added again on every retry, and `aborted` is deprecated. Use `res.on("close")` / `req.on("close")` instead. | `proxy/proxyHandler.js:389` |
| **B8** | Low | Chart time labels are formatted on the server with `toLocaleTimeString`. In Docker (UTC, C locale) they will shift. Send epoch timestamps and format in the browser. | `services/metricsService.js:130` |
| **B9** | Low | Simulation state is kept in two places: the LB `serverPool.simulation` and the backend's own `simulation`. They drift apart if a backend restarts. | `controllers/dashboardController.js:13-50`, `backend-server/src/app.js:15` |
| **B10** | Med | **Default backend groups hardcode `server-1/2/3`.** Servers registered under other IDs (e.g. Docker-style `backend-1`) leave the `users`, `products` and `special` groups empty, and traffic falls back to `default` without any warning. | `routing/routeRuleEngine.js:51-65` |

### 4.2 Security

| ID | Sev | Finding | Location |
|---|---|---|---|
| **S1** | **High (blocks a public demo)** | **Every dashboard visitor is an admin.** The BFF adds `ADMIN_API_KEY` to every request it forwards. The dashboard has no login, so anyone who can open it can add/remove servers, change routing, and start a 100k-request, 500-concurrency load test. That is fine on localhost, but it must be fixed before a public deploy, with auth or a read-only demo mode. | `frontend/src/app/api/[...path]/route.ts:35-36` |
| S2 | Med | Read-only control endpoints (`/api/dashboard/*` GETs) are public on `:9000`. They expose the topology, request paths and IDs. | `routes/dashboardRoutes.js` |
| S3 | Low | **The admin key doubles as the affinity HMAC secret.** The secret is `AFFINITY_SECRET`, else `ADMIN_API_KEY`, else random bytes. If neither is set, sticky cookies break on every restart. Rotating the admin key also invalidates every sticky cookie. Fix: require a dedicated `AFFINITY_SECRET`. | `routing/sessionAffinity.js:24-28` |
| S4 | Med | CORS allows **any** `http://localhost:*` / `127.0.0.1:*` origin with credentials, regardless of the allowlist. | `middleware/cors.js` |
| S5 | Low | When no `Origin` header is sent, CORS still returns `Access-Control-Allow-Origin` plus credentials. This is harmless, but noisy. | `middleware/cors.js` |
| S6 | Low | The proxy and the control API share port 9000. Production LBs separate the data plane from the admin plane. | `app.js` |
| S7 | Low | There is no rate limiting at the LB. | none |

The SSRF validator is in good shape. It blocks link-local, metadata, `0/8` and broadcast addresses after DNS resolution, and **does not** block RFC1918. So Docker service names (`backend-1` → `172.x`) will work once they are added to `ALLOWED_BACKEND_HOSTS`. Not a blocker.

### 4.3 Frontend / UX ("congested, not appealing")

| ID | Finding | Evidence |
|---|---|---|
| F1 | **Status chrome is hardcoded and wrong.** It always shows "LB Online (9000)", "Round Robin" and "Port: 9000", even when the LB is down or running another algorithm. | `Header.tsx:53,58`, `Sidebar.tsx:107,114` |
| F2 | **Some pages are oversized.** `load-testing/page.tsx` is 855 lines, with 183 `className`s and 17 `useState`s. `algorithms/page.tsx` is 446 lines and `routing/page.tsx` 364. Config forms, live progress and results all share one scroll. | `wc -l` |
| F3 | **No design system.** `globals.css` has 24 lines and only two tokens. Colours are raw Tailwind classes and hardcoded hex in each chart (`#6366f1`, `#3b82f6`, …). Dark mode only follows `prefers-color-scheme`; there is no toggle. | `globals.css`, `components/analytics/*` |
| F4 | **Polling, not streaming.** Every page runs its own `setInterval` every 3 s, and data is not shared between pages. Charts reset on navigation. | `hooks/use*Data.ts` |
| F5 | **Everything is `"use client"`**, including the dashboard layout, so React Server Components are not used. | `(dashboard)/layout.tsx:1` |
| F6 | **No visual of the core idea.** There is no live topology or traffic-flow view (client → LB → backends with animated request dots). That is the "wow" screen for a load balancer. | none |
| F7 | Lint errors (§3). | none |
| F8 | No empty, error or offline states for "LB unreachable" beyond a generic error. | none |
| F9 | Placeholder `public/*.svg` files from the Next template and the default `frontend/README.md`. | `frontend/public` |

### 4.4 Architecture & DevEx

| ID | Finding |
|---|---|
| A1 | **No persistence.** Servers, routes, groups, algorithm, metrics and test history are all lost on restart. |
| A2 | **Single LB instance only.** The state is not shareable, so you cannot run 2 LB replicas. Redis fixes this (shared runtime state such as CB status and rate-limit counters). |
| A3 | **No containerisation.** There are no Dockerfiles or compose file. `next.config.ts` has no `output: "standalone"`. |
| A4 | **The integration test is Windows-only and destructive.** It uses PowerShell `Get-NetTCPConnection` and `taskkill` to kill **whatever** is on 8001–8003 and 9000, which would kill a running compose stack. It cannot run in Linux CI. (`tests/integrationTest.js:15-46`) |
| A5 | No test framework, coverage, or CI pipeline. |
| A6 | Logging uses `console.log` throughout. It has no levels and no JSON, so logs can't be shipped. |
| A7 | No Prometheus `/metrics` endpoint. Metrics are only available through the custom JSON API. |
| A8 | Plain JS on the LB and backend; only the frontend uses TypeScript. |

### 4.5 Housekeeping

- **No git repository.** Make this the first step of Phase 0, so every phase is a reviewable, revertible commit.
- `frontend/.env.local` contains `ADMIN_API_KEY=test-admin-key`. It is git-ignored, but make sure it never ships.
- `frontend/tsconfig.tsbuildinfo` is a build artifact in the tree; add it to `.gitignore`.
- `load-balancer/package.json` still says *"Layer 7 HTTP Load Balancer using Round Robin"*.
- Three overlapping audit reports and a 468-line README with long feature lists. Consolidate them in the final phase.
- **Nothing loads the `.env` files.** No dotenv, `--env-file` or `process.loadEnvFile` is used in the LB or backend, so `load-balancer/.env.example` and `backend-server/.env.example` only document variables. Variables must be set in the shell (or via compose `env_file` from Phase 1).
- The `core/roundRobin.js` "backward-compat adapter" is probably dead code; verify before removing it.

---

## 5. Gap Analysis Against Your Goals

| Goal | Current | Gap |
|---|---|---|
| Docker for the backend | none | Dockerfiles for 3 services, compose with N named backends, healthchecks, env wiring |
| Richer backend with many API types | 1 echo endpoint | A domain service with REST CRUD, pagination/filter/sort, auth, file upload, SSE, WebSocket, maybe GraphQL. **WebSocket and SSE need LB changes first:** `upgrade` is stripped as a hop-by-hop header (`proxyHandler.js:23`), and the proxy only handles HTTP/1.1 request/response. |
| Database and related APIs | none | Postgres, ORM and migrations, seed data. The APIs should match the **existing routing rules** (`/api/users` → `users` group, `/api/products` → `products` group, `x-version: v2` → `special`), so the routing demo hits real handlers instead of the catch-all. |
| Redis | none | Cache-aside on the backend (visible via an `X-Cache: HIT/MISS` header), rate limiting at the LB, shared affinity secret and LB state, pub/sub for live dashboard events |
| Frontend enhancement | dense, static chrome | Design tokens, a component library, a split-up page layout, live topology, SSE instead of polling, dark/light toggle |

---

## 6. Target Architecture (end state)

```text
                        ┌──────────────────────────┐
 Browser ──────────────►│ frontend (Next.js) :3000 │── BFF (session auth / demo mode)
                        └────────────┬─────────────┘
                                     │ admin API + SSE
 Clients / k6 ────────► ┌────────────▼─────────────┐      ┌───────────┐
                        │  load-balancer :9000     │◄────►│  Redis    │ rate limits, affinity,
                        │  data plane  (proxy)     │      │  :6379    │ shared state, pub/sub
                        │  admin plane :9100       │      └─────▲─────┘
                        └──┬─────────┬─────────┬───┘            │
                           ▼         ▼         ▼                │ cache-aside
                      backend-1  backend-2  backend-3 ──────────┘
                      (same image, different SERVER_ID)
                           │         │         │
                           └─────────┼─────────┘
                                ┌────▼─────┐
                                │ Postgres │ app data + LB control-plane config
                                │  :5432   │
                                └──────────┘
        (optional) Prometheus :9090 ◄── /metrics   Grafana :3001
```

---

## 7. Feature Ideas: Ranked by Portfolio Impact ÷ Effort

| # | Feature | Impact | Effort | Phase |
|---|---|---|---|---|
| 1 | `docker compose up` brings up everything | ★★★★★ | M | 1 |
| 2 | **Live topology / traffic-flow view** (animated request dots LB→backend, colour by status) | ★★★★★ | M | 6 |
| 3 | Real domain API (users / products / orders) with Postgres | ★★★★★ | M | 2 |
| 4 | Redis cache with a visible `X-Cache` header and a cache hit-rate chart | ★★★★ | S | 3 |
| 5 | Rate limiting at the LB (token bucket in Redis), shown as 429s in the dashboard | ★★★★ | S | 3 |
| 6 | SSE live stream instead of polling | ★★★★ | S | 5 |
| 7 | WebSocket proxying with a backend chat/ticker demo | ★★★★ | M | 4 |
| 8 | Chaos panel (kill or slow a container, watch failover live) | ★★★★ | S (much already exists as "simulation") | 6 |
| 9 | Prometheus `/metrics` and a provisioned Grafana dashboard | ★★★★ | M | 7 |
| 10 | Persisted control plane (rules and servers survive restart) with an audit log of admin actions | ★★★ | M | 5 |
| 11 | Login / RBAC (admin vs viewer) or a read-only public demo mode | ★★★ | M | 8 |
| 12 | Load-test comparison (run A vs B across algorithms, overlay p95 curves) | ★★★ | S | 6 |
| 13 | OpenAPI / Swagger UI for the backend and the LB admin API | ★★★ | S | 2 |
| 14 | GitHub Actions CI (lint, typecheck, unit, compose-based integration) | ★★★ | S | 8 |
| 15 | Structured logs (pino) and request-ID correlation across LB and backend | ★★★ | S | 7 |
| 16 | Multiple LB replicas behind shared Redis state | ★★★ | M | 7 |
| 17 | Response compression, request-size limits, per-route timeouts | ★★ | S | 4 |
| 18 | Canary / blue-green weighted release (route 10% to `v2` group) | ★★★★ | S (rules engine nearly there) | 4 |
| 19 | GraphQL endpoint on the backend (an "API type" variety) | ★★ | M | 4 |
| 20 | TLS termination at the LB (self-signed in dev) | ★★ | M | 7 |
| 21 | OpenTelemetry tracing with Jaeger | ★★ | M | 7 |
| 22 | Deploy a live demo (Fly.io / Render / a VPS) with a public read-only link | ★★★★ | M | 8 |

---

## 8. Phased Execution Plan

Each phase is one reviewable unit: a git commit or branch, ending with a short `docs/PHASE_N_REPORT.md`. **Exit criteria are hard gates.** The existing 59 tests must stay green unless a phase replaces them on purpose.

### Phase 0: Baseline and quick fixes (small)
**Goal:** a clean, versioned starting point; fix the bugs that would otherwise leak into every later phase.
- `git init`, root `.gitignore` (node_modules, `.env*`, `.next`, `*.tsbuildinfo`), initial commit of the current state.
- Fix **B1**: make `allowRequest()` side-effect free, or split it into `isAvailable()` (read-only) and `acquireProbe()` (called only at dispatch). Add a regression test.
- Fix **B2** (count 5xx as failures, configurable), **B3** (dynamic per-server series) and **B10** (warn when a group's servers are missing).
- Fix **F1** (header and sidebar read the live overview) and the 11 lint errors.
- Make `tests/integrationTest.js` cross-platform: spawn on configurable/ephemeral ports, kill only its own children.
- Update `package.json` descriptions.

**Exit:** `npm test` passes on Windows **and** Linux; `eslint` reports 0 errors; the new B1 regression test passes.

### Phase 1: Dockerisation (medium)
**Goal:** `docker compose up` starts the full system.
- `backend-server/Dockerfile`: multi-stage, `node:22-alpine`, non-root user, `HEALTHCHECK` on `/health`.
- `load-balancer/Dockerfile`: same pattern.
- `frontend/Dockerfile`: set `output: "standalone"` in `next.config.ts`, multi-stage build.
- `docker-compose.yml`:
  - **Explicit** `backend-1/2/3` services from one image with different `SERVER_ID`. Compose `replicas` would give every copy the same ID.
  - `BACKEND_SERVERS=server-1:backend-1:8000,server-2:backend-2:8000,server-3:backend-3:8000` (format `id:host:port`). Keep the IDs as `server-N` so the seeded routing groups still match (see B10). Also set `ALLOWED_BACKEND_HOSTS=backend-1,backend-2,backend-3`.
  - `depends_on: condition: service_healthy`.
  - `env_file:` wiring, because nothing loads `.env` today (§4.5).
  - One network; publish only `3000` and `9000`.
- `.env.example` at the root; `docker-compose.override.yml` for dev hot-reload (bind mounts and `node --watch`).
- Root `Makefile` or npm scripts: `up`, `down`, `logs`, `test`.

**Exit:**
- `docker compose up -d` → all services healthy.
- The dashboard at `:3000` shows 3 healthy backends.
- `curl :9000/api/test` alternates across backends.
- Stopping `backend-2` shows it unhealthy, then recovered, in the UI.
- A new `scripts/compose-smoke` check (curl rotation, `docker compose stop backend-2`, check unhealthy, then recovered) passes. The existing integration test stays self-contained on the host, as made portable in Phase 0.

### Phase 2: Real backend, Postgres and domain APIs (large)
**Goal:** the balancer fronts a believable service.
- **Restructure `backend-server`.** Use a layered structure (routes → controllers → services → repositories), Zod validation, central error handling, pino logging, and graceful shutdown that also closes the DB pool. Optionally migrate to TypeScript.
- **Database.** Postgres 16 in compose, with **Prisma** (recommended for DX and readable schemas) or Drizzle. Migrations run on container start, plus a seed script with realistic fake data (faker).
- **Domain** (matches the existing LB routing rules):
  - `users`: CRUD; `GET /api/users?page&limit&sort&search`; `GET /api/users/:id/orders`
  - `products`: CRUD, filtering by category and price range, full-text search
  - `orders`: create order (a transaction with stock decrement), list, status transitions
  - `auth`: `POST /api/auth/register|login`, JWT access and refresh tokens; protected routes
  - `uploads`: `POST /api/products/:id/image` (multipart), stored on a volume
  - `GET /api/v2/products` returns a different shape, to show `x-version: v2` header routing to the `special` group
  - `/health` (liveness) and `/ready` (DB ping), so the LB health check becomes meaningful
- **OpenAPI.** Generate the spec and serve Swagger UI at `/docs`.
- Keep `/_simulation` and `/api/test` so all existing tests still work.
- **Tests.** Vitest and Supertest against a test DB (Testcontainers or a compose test profile).

**Exit:**
- Swagger lists all endpoints.
- Seeded data is returned through the LB.
- `x-served-by` shows `users` traffic only on backend-1/2, per the routing rules.
- API test suite green; all previous tests green.

### Phase 3: Redis (medium)
**Goal:** Redis used in ways a viewer can **see**.
- Redis 7 in compose, with a healthcheck.
- **Backend cache-aside** on `GET /products`, `GET /products/:id` and `GET /users/:id`; invalidate on write; `X-Cache: HIT|MISS` response header.
- **LB rate limiting.** A per-IP and per-route token bucket (an atomic Lua script) that returns 429 with `Retry-After`. Configurable from the dashboard.
- **Shared LB state.**
  - Optional server-side sticky mappings in Redis, for affinity without cookies (e.g. API clients). A dedicated `AFFINITY_SECRET` is still required (**S3**).
  - Circuit-breaker state is published so a second LB replica sees it.
- **Pub/Sub channel `lb:events`**: health changes, CB transitions, admin actions. This feeds the Phase 5 SSE stream.
- Dashboard: cache hit-rate card and rate-limit rejections chart.

**Exit:**
- A repeated GET shows MISS then HIT.
- A burst returns 429s that are visible in the dashboard.
- Two LB replicas share the same rate-limit counters and CB events.

**Outcome (done 2026-12-19):** all exit criteria met and verified against the compose stack with the `ha` profile (lb-1 on :9000, lb-2 on :9001). Deliberate deviations:
- **Cache scope:** public catalogue reads (products, product detail, reviews, categories, v2 listing) are cached. `GET /users/:id` is *not*: per-user, authorised responses are a poor fit for a shared cache. Invalidation is namespace-wide via a version counter, triggered by product/review writes and by orders and cancellations, which change stock.
- **Rate-limit scope:** per client IP across all proxied routes, not per route. The policy is editable from the dashboard, stored in Redis and propagated over pub/sub. 429s are counted separately, not as failures. The LB's own load tests bypass the limit with a per-process token.
- **Circuit breakers stay per instance.** Each proxy judges backends from its own traffic, which is the standard design. Sharing breaker *state* would let one replica's network problem eject healthy backends everywhere. Transitions are published as cluster events, so every replica's dashboard sees them.
- **Server-side sticky mappings** are not built. HMAC cookies already work across replicas because the secret is shared.
- **Dashboard:** a Traffic Control page (policy editor, limiter stats, cache KPIs, event feed) and overview KPIs. A rate-limit time-series chart is left for the Phase 6 redesign; the per-bucket data (`rate_limited`, `cache_hits`, `cache_misses`) is already in `/metrics`.
- **Resilience found in testing:** when the Redis container stops, its DNS lookup takes ~4 s to fail. Fast reconnects exhausted libuv's thread pool and stalled the proxy for 7 s. Fixed with non-overlapping exponential backoff and a larger thread pool. During a Redis outage, latency stays flat and responses use `X-Cache: BYPASS` and the in-memory limiter; both services reconnect automatically.

### Phase 4: More API types, with LB support first (medium)
**Goal:** the LB handles more than plain request/response; the backend demonstrates each type.
- **LB:**
  - Handle the `upgrade` event on the HTTP server and pipe sockets both ways, so WebSockets are proxied.
  - Make sure SSE (`text/event-stream`) is not buffered and is excluded from the proxy timeout.
  - Fix **B4** (stream the body, or reject over-limit bodies with 413) and **B6** (honour `retryableStatusCodes` for idempotent methods).
- **Backend:**
  - WebSocket `/ws/ticker` (live price or stock updates).
  - SSE `/api/orders/stream`.
  - Optional GraphQL `/graphql` (read-only products and users).
  - Webhook receiver with signature verification.
  - A long-running job endpoint (202 Accepted + polling, backed by a BullMQ job on Redis).
- **Routing:** canary weights in rules (for example 90/10 between `default` and `special`).
- **Tests:** WS echo through the LB, SSE through the LB, canary split within tolerance.

**Exit:** a WS client connects through `:9000` and receives ticks; the canary split is measured at roughly 90/10 over 1k requests.

**Outcome (done 2026-12-19):** both exit criteria are met against the compose stack. WebSocket ticks arrive through `:9000` and `:9001`. The seeded `/api/categories` canary measured 9.9% on server-3 over 1,000 load-test requests. Every listed item was built, including the optional GraphQL. Notes:
- **B4:** bodies stream with backpressure and a 1 MB replay buffer. Retries happen only when the full body was buffered. Bodies over 10 MB get 413, whether declared or chunked (10 MB is above the backend's 2 MB image upload limit).
- **B6:** 502/503 are retried for idempotent methods only. 500 passes through, so the backend failure simulation still surfaces.
- **Pre-existing bug fixed:** a backend dying mid-response used to leave the client connection hanging. Responses now use `stream.pipeline`.
- **Streams:** WebSocket tunnels and SSE streams are tracked in a registry instead of `activeRequests`, so they don't block drain-first removal. Shutdown closes them immediately.
- **Canary:** split per request (not per client IP). Falls back to the stable group if the canary group is unhealthy; a valid affinity cookie wins. A seeded `stable` group (server-1/2) makes the split visible in per-server counts.
- **Backend realtime:** a Redis pub/sub bus with in-process fallback. The ticker runs on one replica at a time via a Redis lease with failover. SSE auth uses single-use 60 s tickets, because `EventSource` can't send headers.
- **Webhooks:** idempotency is stored in Postgres (a `webhook_events` table, new migration) rather than Redis, so it survives Redis loss and records an audit outcome per event.
- **Jobs:** BullMQ forced Redis from `allkeys-lru` to `noeviction`. Cache entries and buckets carry TTLs, and failed writes degrade gracefully.
- **Found in testing:** Redis pub/sub channels ignore the logical database. With the stack running, test processes on DB 1/2 received the stack's messages (and vice versa: a unit test's rate-limit policy could reach the live load balancers). Channel names now include the database number on both services.
- **Integration isolation:** the integration test's backends now use Redis DB 3 with the job worker off, so they no longer join the running stack's ticker lease or job queue. Lease owners are unique per process.
- **Canaries:** a disabled canary keeps its remembered group but is not validated and does not block deleting that group.
- **GraphQL:** graphql 17 + graphql-http, lazy resolvers, depth limit 6 and a cost limit of 2000 (fields × list fan-out, aliases included). N+1 batching (DataLoader) is deliberately left out for a read-only demo API.
- **Deferred to Phase 5:** proxied SSE streams use the shared keep-alive agent, so many streams to one backend can delay its ordinary requests. Fix: a separate agent for `Accept: text/event-stream`.

### Phase 5: Persistent control plane and real-time dashboard feed (medium)
**Goal:** the LB behaves like real infrastructure.
- Persist servers, groups, rules, algorithm and load-test history in Postgres (a separate schema, `lb_config`), loaded at boot. Use Redis for hot runtime state.
- Admin audit log table (who changed what, when), shown on a new "Activity" page.
- `GET /api/dashboard/stream`: SSE carrying overview, server and event deltas from Redis pub/sub. The frontend replaces its 3-second polling with one shared stream.
- Health checker rise/fall thresholds (fixes **B5**).
- Optional: move the admin API to its own port (`:9100`) (fixes **S6**).

**Exit:** restarting the LB container keeps all configuration; the dashboard updates with no polling requests in the network tab.

**Outcome (done 2026-12-19):** both exit criteria are met against the compose stack (lb-1 + lb-2).
- **Restart:** a server, group, rule, algorithm switch and load test created on `:9000` survived `docker compose restart` of both load balancers, on both `:9000` and `:9001`.
- **No polling:** in Chrome, browsing five dashboard pages for about 40 s under live traffic produced exactly one `/api/` request, `/api/dashboard/stream`.

Notes:
- **Storage:** Postgres via `pg`, not Prisma (the LB is plain JS and needs no generate step). It uses schema `lb_config` in the existing `nexus` database, under the dedicated `LB_DATABASE_URL`, so tools and tests that set `DATABASE_URL` never touch it. Tables share one shape (`id`, `jsonb data`, timestamps). Migrations are versioned and run under an advisory lock.
- **Write path:** each admin request is diffed by before/after snapshot, instead of adding persistence calls to every controller. This also catches every mutation path. Changed entities and the audit row commit before the response; a failed write reverts memory and returns 503. A drain-first removal that completes later is persisted by a hook.
- **Not persisted:** health, breakers, in-flight counts, draining and simulations are runtime state. The rate-limit policy stays in Redis (Phase 3).
- **Replicas:** `config.changed` events name the changed rows, and other replicas reload and apply them as a diff. Verified: a weight change on lb-2 appeared on lb-1 without a restart.
- **Audit log:** covers *all* admin requests, including rejected (`failed`) and unauthorised (`denied`) ones, with field-level before/after. The actor is `dashboard` for BFF requests and the `x-admin-actor` header otherwise; real identities come with Phase 8 auth. Without a database the log keeps 500 entries in memory.
- **Dashboard stream:** samples once per second, pushes changed topics only, starts each (re)connection with a full snapshot, and leaves volatile fields such as uptime out of change detection. The request log streams page 1; other pages re-fetch when new traffic is pushed, not on a timer.
- **B5:** fall 3 / rise 2, with the first probe and admin-triggered probes deciding immediately. Integration tests run with thresholds of 1 to keep their timings.
- **Hardening after review:**
  - The dashboard's EventSource reconnects by itself after an HTTP error, such as the BFF's 502 while a load balancer restarts. Verified in Chrome.
  - Unauthorised mutations are rejected before the write queue, and their audit rows are sampled.
  - Postgres queries time out after 5 s. Verified with `docker compose pause postgres`: 503 after 10 s with no change in memory, then 200 after unpausing.
  - Replicas reconcile with the store every 30 s, in case pub/sub dropped a notification.
- **S6 (separate admin port):** deferred to Phase 8 together with dashboard auth, since it changes the BFF URL, CORS, compose, the tests and the docs at once.
- **Still open:** proxied SSE streams share the keep-alive agent (Phase 4 note). Metrics and the request log are still per instance and in memory (Phase 7).

### Phase 6: Frontend redesign (large)
**Goal:** "not congested, looks like a product".
- **Design foundation**
  - **shadcn/ui** (Radix + Tailwind), plus a token layer in `globals.css`: colours, radii, spacing, chart palette.
  - Inter or Geist font.
  - Dark/light toggle (`next-themes`).
  - A consistent `PageHeader`, `StatCard`, `DataTable` and `EmptyState`.
- **Layout**
  - Collapsible icon sidebar with grouped nav (Monitor: Overview / Topology / Analytics / Requests; Configure: Servers / Routing / Algorithms; Tools: Load Test / Chaos).
  - Command palette (⌘K).
  - Live LB status pill driven by the stream.
- **De-congest**
  - Split pages into tabs and side sheets. Load Testing becomes: config in a side panel, a live run view, and results history with comparison.
  - Use progressive disclosure for advanced settings.
  - Cap each viewport at 4 KPI cards.
- **New views**
  - **Live Topology:** React Flow or a custom SVG with animated packets, colour-coded health and CB state.
  - **Chaos panel:** kill or slow or fail a backend, then watch the topology react.
  - Cache and rate-limit panels from Phase 3.
- **Data layer:** TanStack Query, fed by the SSE stream, with optimistic mutations.
- **Quality**
  - Skeletons, toasts, error boundaries, responsive layouts down to 375 px, keyboard accessibility.
  - Playwright smoke tests for each page.

**Exit:**
- No page component over ~250 lines.
- Lighthouse accessibility ≥ 95.
- Playwright suite green.
- Before/after screenshots in the phase report.

> **Ordering choice:** Phase 6 comes after the data phases so new screens (cache, rate limit, WS, topology) are designed once. If you would rather fix how it looks first, Phase 6 can move to straight after Phase 1. Most of it is independent, and the new views would be added later.

### Phase 7: Observability and scale (medium)
- pino JSON logs everywhere, with request-ID correlation from LB to backend.
- `/metrics` (prom-client) on the LB and backends; Prometheus and a **provisioned Grafana dashboard** in compose (`--profile observability`).
- Optional OpenTelemetry and Jaeger traces through LB → backend → Postgres/Redis.
- Two LB replicas sharing Redis state, to show horizontal scaling.
- A k6 script and a benchmark table in the README (RPS, p95 per algorithm).

**Exit:** Grafana shows live RPS, p95 and error rate per backend during a load test.

### Phase 8: Hardening, CI and showcase (medium)
- **Auth:** dashboard login (NextAuth or custom JWT) with `admin` / `viewer` roles, **or** a public read-only demo mode with a rate-limited "chaos" sandbox. Fixes **S1** and **S2**.
- **GitHub Actions:** lint → typecheck → unit → compose-up integration → Playwright → build images (push to GHCR).
- Deploy a live demo.
- **Docs:**
  - One concise README: hero GIF, architecture diagram, "run in 1 command", feature highlights, tech-stack badges, design-decision notes (e.g. why smooth WRR, why HMAC affinity).
  - Archive the old step reports under `docs/history/`.
  - Add `ARCHITECTURE.md` and `CONTRIBUTING.md`.

**Exit:** the CI badge is green on `main`; the public demo URL works; the README renders with GIFs.

---

## 9. Decisions Needed From You Before Starting

1. **Database / ORM:** Postgres + Prisma *(recommended)* or Postgres + Drizzle?
2. **Backend language:** keep JS, or migrate `backend-server` to **TypeScript** in Phase 2 *(recommended, since it matches the frontend and looks stronger)*? The LB core can stay JS, or be migrated later.
3. **Domain theme for the backend:** e-commerce (users / products / orders) *(recommended; it fits the existing `/api/users` and `/api/products` rules)*, or something else?
4. **UI kit:** shadcn/ui *(recommended)* or another library?
5. **Phase order:** data-first (as written), or frontend redesign right after Docker?
6. **Deploy target** for the live demo (Phase 8): Fly.io, Render, Railway, or your own VPS?

---

## 10. Appendix: Useful Commands (current, pre-Docker)

```bash
# backends (3 terminals)
cd backend-server && npm run start:1   # :8001
cd backend-server && npm run start:2   # :8002
cd backend-server && npm run start:3   # :8003
# load balancer
cd load-balancer && ADMIN_API_KEY=test-admin-key npm start   # :9000  (bash)
cd load-balancer; $env:ADMIN_API_KEY="test-admin-key"; npm start   # PowerShell
# dashboard
cd frontend && npm run dev   # :3000
# tests (kills processes on 8001-8003/9000 — see A4)
npm test
```
