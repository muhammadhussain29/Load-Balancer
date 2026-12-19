# Nexus — Layer 7 Load Balancer, Shop API & Control Dashboard

A from-scratch **HTTP (Layer 7) load balancer** written in Node.js. It runs in front of a horizontally scaled **TypeScript e-commerce API** (Postgres + Prisma, Redis cache) and comes with a **Next.js dashboard** for watching and controlling traffic live. One command starts the whole system in Docker.

> **What this project demonstrates:** reverse proxying, 8 load-balancing algorithms, circuit breakers, safe retries, health checking, draining, rule-based routing, sticky sessions, distributed rate limiting and multi-replica shared state through Redis. Behind the proxy is a production-style API with JWT auth, transactional orders, OpenAPI docs, tests and containerised deployment.

---

## Contents

1. [Quick start](#1-quick-start)
2. [Architecture](#2-architecture)
3. [Feature overview](#3-feature-overview)
4. [Load balancer in depth](#4-load-balancer-in-depth)
5. [Shop API (backend)](#5-shop-api-backend)
6. [Dashboard (frontend)](#6-dashboard-frontend)
7. [Configuration](#7-configuration)
8. [Testing](#8-testing)
9. [Local development without Docker](#9-local-development-without-docker)
10. [Project structure](#10-project-structure)
11. [Roadmap & status](#11-roadmap--status)

---

## 1. Quick start

**Requirements:** Docker with Compose v2.

```bash
cp .env.example .env            # then set the secrets in .env
docker compose up -d --build    # or: npm run docker:up
```

| URL | What |
|---|---|
| http://localhost:3000 | Control dashboard |
| http://localhost:9000 | Load balancer (public entry point for API traffic) |
| http://localhost:9000/docs | Swagger UI for the Shop API (served through the load balancer) |
| http://localhost:9000/api/dashboard/overview | Load balancer management API |
| `localhost:5433` | Postgres (published for local development and tests) |
| `localhost:6380` | Redis (published for local development and tests) |
| http://localhost:9001 | Second load-balancer replica (only with `--profile ha`) |

Try it:

```bash
# Watch requests rotate across replicas
for i in 1 2 3 4; do curl -si localhost:9000/api/system/info | grep -i x-served-by; done

# Path routing: /api/products → "products" backend group (server-2, server-3)
curl -si "localhost:9000/api/products?category=electronics&sort=price_desc&limit=3"

# Header routing: API version pinning → "special" group (server-3), v2 response shape
curl -si -H "x-version: v2" "localhost:9000/api/products?limit=2"

# Redis response cache: first MISS, then HIT (from any replica)
curl -si "localhost:9000/api/products?limit=3" | grep -iE "x-cache|x-served-by"

# Rate limiting: RateLimit-* headers on every response, 429 + Retry-After past the limit
curl -si localhost:9000/api/system/info | grep -i ratelimit

# Canary release: 10% of /api/categories goes to server-3 (x-canary: true|false)
for i in $(seq 1 20); do curl -s -o /dev/null -D - localhost:9000/api/categories | grep -i x-canary; done

# Server-Sent Events through the LB (live ticker; Ctrl+C to stop)
curl -N localhost:9000/api/ticker/stream

# WebSocket through the LB (Node 22 has a global WebSocket client)
node -e 'const ws=new WebSocket("ws://localhost:9000/ws/ticker");ws.onmessage=e=>console.log(e.data.slice(0,120))'

# GraphQL
curl -s localhost:9000/graphql -H "Content-Type: application/json" \
  -d '{"query":"{ products(first: 3, sort: RATING) { nodes { name price category { name } } } }"}'

# Log in (seeded accounts) and place an order
curl -s -H "Content-Type: application/json" \
  -d '{"email":"customer1@nexus.dev","password":"Password123!"}' localhost:9000/api/auth/login

# Pay for an order with a signed webhook (run twice with the same --id to see idempotency)
node scripts/send-webhook.mjs --order <orderId> --id evt_demo_1
```

**Seeded accounts:** `admin@nexus.dev` / `Admin123!` (ADMIN), and `customer1..24@nexus.dev` / `Password123!` (CUSTOMER).

Run two load-balancer replicas sharing configuration, rate limits and events: `docker compose --profile ha up -d` (lb-2 on :9001). A change made on either replica normally appears on the other at once. If a notification is lost, for example during a Redis outage, the replicas still converge within 30 seconds.

Configuration made through the dashboard or the management API (servers, groups, rules, algorithm) is stored in Postgres and **survives restarts**. Every admin request is listed on the dashboard's **Activity** page.

Other commands: `npm run docker:logs`, `npm run docker:watch` (rebuild on source change), `npm run docker:smoke` (end-to-end failover check), `npm run docker:down`.

---

## 2. Architecture

```text
                    ┌───────────────────────────────┐
  Browser ─────────►│  frontend  (Next.js 16)  :3000 │
                    │  BFF route /api/* injects the  │
                    │  admin key server-side         │
                    └───────────────┬───────────────┘
                                    │ management API
  API clients ─────►┌───────────────▼───────────────┐
  (curl, k6, ...)   │  load-balancer  (Node.js) :9000│
                    │  • 8 strategies, hot-swappable │
                    │  • path/header/host rules      │
                    │  • HMAC sticky sessions        │
                    │  • circuit breakers, retries   │
                    │  • health checks, draining     │
                    │  • rate limiting (token bucket)│◄──┐
                    │  • metrics + load-test engine  │   │ shared buckets,
                    │  • config + audit in Postgres  │   │ policy, events,
                    │  • live dashboard feed (SSE)   │   │ config changes
                    └───┬───────────┬───────────┬───┘   │
                        │   (optional lb-2 :9001) ◄─────┤ (pub/sub)
                        │           │           │       │
                        ▼           ▼           ▼
                   backend-1   backend-2   backend-3      same image,
                   (server-1)  (server-2)  (server-3)     different SERVER_ID
                        │           │           │
                        └─────┬─────┴─────┬─────┴───────┐
                              ▼           ▼             ▼
                        ┌──────────┐  ┌─────────────┐ ┌───────┐
                        │ Postgres │  │ uploads vol │ │ Redis │  response cache,
                        └──────────┘  └─────────────┘ └───────┘  rate limits, events
                  shop data (public schema) + LB control plane & audit log (lb_config)
         backend-migrate (one-shot): prisma migrate deploy + seed, then exits
```

**Startup order:** postgres + redis (healthy) → backend-migrate (completed) → backends (healthy) → load-balancer (loads its stored configuration, then becomes healthy) → frontend. Only ports 3000, 9000, 5433 and 6380 (plus 9001 with `ha`) are published; the backends are reachable only through the load balancer.

### Request lifecycle

1. A client calls `:9000/api/...`. The load balancer assigns or propagates an `x-request-id`.
2. Internal paths (`/_*`, including encoded and traversal variants) are rejected with 403. The client's **token bucket** is checked (shared in Redis); over-limit requests get 429 with `Retry-After`.
3. The **rule engine** matches rules in priority order (header → path → host) and picks a **backend group**. A **sticky-session cookie**, if present and valid, pins the request to one server.
4. The active **strategy** picks a server among the group's *eligible* servers: healthy, enabled, not draining, and with a circuit that allows traffic.
5. The request is streamed to the backend over a keep-alive pool. Connection failures are **retried** on another server when safe (idempotency rules).
6. The response streams back with `x-served-by`, `x-lb-instance`, `x-target-group`, `x-matched-rule`, `RateLimit-*`, the backend's `X-Cache` and, when relevant, `x-retry-count` / `x-session-affinity`. Metrics are recorded.

---

## 3. Feature overview

| Area | Features |
|---|---|
| **Load balancing** | Round robin · smooth weighted round robin · random · weighted random · least connections · weighted least connections · IP hash · consistent hashing (virtual nodes). All switchable at runtime. |
| **Routing** | Path (exact/prefix), header (exact/prefix/regex) and host rules; priority ordering; backend groups with fallback chains; HMAC-signed sticky sessions with TTL; canary weights per rule |
| **Protocols** | HTTP/1.1 streaming proxy; WebSocket upgrade tunnelling; unbuffered Server-Sent Events exempt from idle timeouts; request bodies streamed with a bounded replay buffer and a 413 cap |
| **Resilience** | Per-backend circuit breakers (5xx-aware); idempotency-aware retries on alternate backends (connection errors and 502/503); active health checks; zero-downtime draining; graceful shutdown that closes long-lived streams; keep-alive pooling |
| **Shared state (Redis)** | Distributed token-bucket rate limiting (atomic Lua, Redis clock) with in-memory fallback; cluster-wide policy; cluster event feed over pub/sub; optional second LB replica |
| **Control plane** | Servers, groups, rules and algorithm persisted in Postgres and loaded at boot; changes propagate to every replica; admin audit log with before/after per change; load-test history kept |
| **Operations** | Live metrics and per-server distribution pushed to the dashboard over SSE (no polling); request log with filters; built-in concurrent load tester (p50/p95/p99); failure/latency simulation per backend |
| **Security** | SSRF-validated server registration; internal-path sandboxing; timing-safe admin API key; security headers; admin secrets kept server-side via the BFF |
| **Shop API** | REST with JWT auth and rotating refresh tokens; RBAC; users, categories, products, reviews, orders; search/filter/sort/paginate; v1/v2 API versioning; image uploads; OpenAPI 3.1 + Swagger UI |
| **More API types** | WebSocket ticker; SSE ticker and order-event streams (cross-replica via Redis pub/sub); read-only GraphQL with depth and cost limits; HMAC-signed idempotent payment webhooks; asynchronous BullMQ report jobs (202 + polling) |
| **Data** | Postgres 17, Prisma 7 migrations, deterministic seed data, transactional stock reservation (no overselling), Redis cache-aside with O(1) invalidation |
| **Dashboard** | Overview KPIs, server fleet control, routing rule editor with canary releases, traffic control (rate limits, cache, cluster events, live WebSocket ticker), algorithm switcher, load-testing console, analytics charts, request log |
| **Delivery** | Multi-stage Docker images (non-root, health checks), compose stack with health-gated startup, compose watch, smoke test |
| **Quality** | 81 load-balancer unit tests, 21 end-to-end integration tests, 69 API tests, ESLint/TypeScript clean |

---

## 4. Load balancer in depth

Plain Node.js (`node:http`) plus Express for routing the management API. No proxy libraries.

### Algorithms (`load-balancer/src/strategies`)

| Id | Behaviour |
|---|---|
| `round-robin` | Sequential rotation |
| `weighted-round-robin` | Nginx-style *smooth* weighting (interleaves rather than bursts) |
| `random` / `weighted-random` | Uniform, or cumulative-weight probability |
| `least-connections` | Fewest in-flight requests; round-robin tie-break |
| `weighted-least-connections` | Lowest `active / weight` |
| `ip-hash` | FNV-1a hash of the client IP (stateless affinity) |
| `consistent-hash` | Hash ring with virtual nodes; minimal remapping when servers change |

Switch with `PUT /api/dashboard/algorithm {"algorithm":"least-connections"}` or from the dashboard. Strategies drop their caches automatically when the pool changes.

### Routing rules & backend groups (`load-balancer/src/routing`)

Seeded defaults (editable at runtime):

| Priority | Rule | Target group | Servers |
|---|---|---|---|
| 5 | Header `x-version: v2` | `special` | server-3 |
| 10 | Path prefix `/api/users` (sticky sessions on) | `users` | server-1, server-2 |
| 20 | Path prefix `/api/products` | `products` | server-2, server-3 |
| 25 | Path prefix `/api/categories`, **canary 10%** | `stable` (90%) / `special` (10%) | server-1, server-2 / server-3 |
| 40 | Host `api.internal.local` | `users` | server-1, server-2 |
| — | Everything else | `default` | all servers |

- Groups fall back to `default` when none of their members are eligible.
- **Canary weights:** a rule can send `weight`% of the requests it matches to a second group.
  - The split is decided per request, not per client.
  - If the canary group has no healthy servers, traffic stays on the stable group.
  - A valid sticky-session cookie wins over the split.
  - Responses carry `x-canary: true|false`.
  - Editing other fields of a rule keeps its canary, and a group used as a canary target cannot be deleted.
- `GET /api/dashboard/backend-groups` reports `missingServerIds` for members that aren't registered.

### Reliability

- **Circuit breaker:** CLOSED → OPEN after 5 consecutive failures (connection errors or upstream 5xx) → HALF_OPEN after 10 s, which allows one probe request → CLOSED after 2 successful probes.
  - Eligibility checks have no side effects; a probe slot is claimed only when a request is actually sent.
- **Retries:** at most 2, only on another eligible backend, and only when safe.
  - Connection-refused failures are retried for any method.
  - Failures after the connection opened, and upstream `502`/`503` (`PROXY_RETRYABLE_STATUS_CODES`), are retried only for idempotent methods.
  - Nothing is retried once response headers have been sent, or when the request body was too large to keep for replay.
- **Request bodies:** streamed upstream with backpressure while up to `PROXY_REPLAY_BUFFER_BYTES` (1 MB) is kept for replay. Larger bodies stream through but are never retried. Bodies over `PROXY_MAX_BODY_BYTES` (10 MB) are rejected with 413, whether declared or chunked.
- **Streaming:**
  - **WebSocket upgrades** pass the same gates as HTTP: shutdown, internal-path block, rate limit, routing and affinity, circuit breaker, handshake retries. The sockets are then tunnelled.
  - **Server-Sent Events** are flushed immediately and exempt from idle timeouts.
  - A backend dying mid-response closes the client connection instead of hanging it.
  - Long-lived streams are counted separately from active requests, so they don't block draining, and shutdown closes them at once.
- **Health checks:** `GET /health` on every backend at a fixed interval.
  - A server leaves rotation after `HEALTH_CHECK_FALL` (3) consecutive failed probes and returns after `HEALTH_CHECK_RISE` (2) successful ones, so one lost probe doesn't flap it.
  - With compose's 3 s interval, a dead backend leaves rotation after about 9 s; the circuit breaker and retries cover the gap. A recovered one returns after about 6 s.
  - The first probe of a new server, and the probe after an admin toggles simulated failure, decide immediately.
- **Draining:** a draining server takes no new requests while in-flight ones finish. `drainFirst` removal deletes the server once it is idle.
- **Graceful shutdown:** on SIGTERM, open WebSocket and SSE streams are closed, new traffic gets 503, in-flight requests drain (10 s deadline), then remaining sockets are closed.

### Rate limiting & shared state (`load-balancer/src/services`)

- **Token bucket per client IP.** Defaults: burst 200, refill 100 req/s. It runs as one atomic Lua script on the Redis server clock, so every replica draws from the same bucket. If Redis is not configured or unreachable, each instance falls back to bounded in-memory buckets.
- **Headers:** every proxied response carries `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`. Rejections return 429 with `Retry-After` and are counted separately from failures.
- **Load-test bypass:** the LB's own load tests skip the limit using a random per-process token, which is stripped before proxying.
- **Cluster-wide policy:** `PUT /rate-limit` saves the policy in Redis and broadcasts it, so running replicas apply it at once and new replicas load it at startup.
- **Event feed:** health flips, circuit-breaker transitions, server lifecycle, algorithm switches and every successful admin mutation are published on `nexus:lb:events`. Each replica keeps the last 200 events from the whole cluster.
- **Circuit breakers stay per instance** on purpose: each proxy judges backends from its own traffic. Their transitions are still shared as events.
- **Redis outages:** the Redis client fails fast (150 ms command timeout) and reconnects with non-overlapping exponential backoff, so an outage never adds proxy latency.

### Control plane & audit log (`load-balancer/src/services/controlPlane.js`)

- **What is stored:** servers (id, name, host, port, weight, enabled), backend groups, routing rules (including canaries), the algorithm, and finished load tests. They live in Postgres, schema `lb_config` (`LB_DATABASE_URL`).
- **What is not stored:** runtime state, meaning health, circuit breakers, in-flight counts, draining and simulations. Metrics and the request log stay in memory.
- **Boot:**
  - The stored configuration is loaded *before* the load balancer starts listening.
  - An empty schema is seeded once from the built-in defaults. A marker row makes deleted defaults stay deleted.
  - Migrations and seeding run under Postgres advisory locks, so replicas can start together.
- **Writes:**
  - Each admin request is diffed against a before-snapshot. Only the entities it changed are written, in one transaction with its audit row, *before* the response is sent.
  - If the write fails, the in-memory change is undone and the client gets **503 `PERSISTENCE_UNAVAILABLE`**, so memory and database never disagree.
  - Admin writes are serialized per instance.
- **Replicas:**
  - After a commit, a `config.changed` event (Redis pub/sub) names the changed rows. Other replicas reload just those rows.
  - They apply them as a diff, so health, breakers and in-flight counts on other servers are untouched.
  - Pub/sub can lose messages (Redis outage, reconnect, the moment before subscribing). Each replica therefore also re-reads the store every 30 s, and once after it subscribes, and applies any difference.
- **Failures:** queries time out after 5 s, so a stalled database turns admin writes into 503s instead of hanging them.
- **Unauthorised attempts:** these are rejected before entering the write queue. At most 10 per minute are stored, without request bodies, and the rest are counted.
- **Audit log:** each admin request stores:
  - the actor (`x-admin-actor`, `dashboard` via the BFF) and client IP
  - the replica, route, target, HTTP status and outcome (`success` / `failed` / `denied`)
  - before/after values for every changed entity.

  Rejected and unauthorised attempts are recorded too.
- **`BACKEND_SERVERS` only seeds an empty store.** After the first boot, the stored servers win. To start over, run `docker compose exec postgres psql -U nexus -d nexus -c "DROP SCHEMA lb_config CASCADE"` and restart the load balancers.
- **Without `LB_DATABASE_URL`**, or when Postgres is unreachable for `LB_DATABASE_CONNECT_TIMEOUT_MS` at boot, everything runs in memory as before. The audit log then keeps the last 500 entries. Status is reported as `persistence` in `/overview` and `/cluster`.

### Live dashboard feed (`GET /api/dashboard/stream`)

- **What it sends:** Server-Sent Events, one event per topic: `overview`, `servers`, `metrics`, `requests` (newest 25), `events`, `cluster`, `rate_limit`, `load_test`.
- **When:**
  - A client gets every topic when it connects, and again after any reconnect.
  - After that, topics are sampled every `DASHBOARD_STREAM_INTERVAL_MS` (1 s), and a topic is sent only when its content changed. An idle cluster sends only 15-second heartbeats.
- **Cost:** sampling is shared by all clients and stops when the last one disconnects. Shutdown closes the streams immediately.

### Management API (`/api/dashboard`)

`GET` endpoints are open. Mutations require `x-api-key: <ADMIN_API_KEY>` (or `Authorization: Bearer`).

| Method & path | Purpose |
|---|---|
| `GET /overview`, `/servers`, `/metrics`, `/requests?page&limit&method&status&serverId&search` | Telemetry |
| `POST /servers`, `PUT /servers/:id`, `DELETE /servers/:id?drainFirst=true` | Fleet management (SSRF-validated) |
| `POST /servers/:id/enable\|disable\|drain\|undrain\|circuit-breaker/reset` | Server state |
| `GET\|POST /servers/:id/simulation` | Inject latency or failures into a backend |
| `GET\|PUT /algorithm` | Read or switch the strategy |
| `GET\|PUT /rate-limit` | Rate-limit policy and limiter stats (PUT applies cluster-wide) |
| `GET /events?limit&type` | Cluster event feed (type prefix filter, e.g. `server`, `circuit`, `admin`) |
| `GET /cluster` | Instance id, Redis status, limiter backend, persistence status |
| `GET /stream` | Live dashboard feed (Server-Sent Events) |
| `GET /audit?limit&before&outcome&entity` | Admin audit log, newest first, cursor pagination (`before` = last id) |

Rules accept an optional `canary: { enabled, targetGroup, weight }`, and `GET /overview` includes the counts of open WebSocket and SSE streams.
| `GET\|POST /routes`, `PUT\|DELETE /routes/:id`, `POST /routes/reorder` | Routing rules |
| `GET\|POST /backend-groups`, `PUT\|DELETE /backend-groups/:name` | Backend groups |
| `GET\|POST /load-tests`, `GET /load-tests/active`, `GET /load-tests/:id`, `POST /load-tests/:id/stop` | Load testing |

---

## 5. Shop API (backend)

TypeScript · Express 5 · Prisma 7 / Postgres · Redis (ioredis) · Zod · JWT · pino · Vitest. Full interactive docs are at **`/docs`**; the raw spec is at `/openapi.json`.

### Endpoints

| Area | Endpoints |
|---|---|
| System | `GET /health` (liveness) · `GET /ready` (DB check) · `GET /api/system/info` · `ALL /api/test` (echo) |
| Auth | `POST /api/auth/register` · `login` · `refresh` · `logout` · `GET /api/auth/me` |
| Users | `GET\|PATCH /api/users/me` · `GET /api/users` (admin) · `GET /api/users/:id` · `PATCH /api/users/:id/role` (admin) · `DELETE /api/users/:id` (admin) · `GET /api/users/:id/orders` |
| Catalogue | `GET /api/categories[/:slug]` · `GET /api/products` · `GET /api/products/:idOrSlug` · `POST\|PATCH\|DELETE /api/products[/:id]` (admin) · `POST /api/products/:id/image` (admin, multipart) |
| Reviews | `GET\|POST /api/products/:id/reviews` |
| Catalogue v2 | `GET /api/v2/products` or any `/api/products` request with `x-version: v2` (cursor pagination, money object, availability enum) |
| Orders | `POST /api/orders` · `GET /api/orders` · `GET /api/orders/:id` · `PATCH /api/orders/:id/status` |
| Realtime | `WS /ws/ticker` · `GET /api/ticker/stream` (SSE) · `POST /api/orders/stream-ticket` · `GET /api/orders/stream` (SSE) · `GET /api/realtime/status` |
| Webhooks | `POST /api/webhooks/payments` (HMAC-signed) |
| Jobs | `POST /api/reports/sales` (admin, 202 Accepted) · `GET /api/jobs/:id` (admin) |
| GraphQL | `GET\|POST /graphql` (products, product, categories, me, user) |

**Product query parameters:** `q`, `category`, `minPrice`, `maxPrice`, `inStock`, `sort=newest|price_asc|price_desc|rating|name`, `page`, `limit`.

### Design notes

- **Response envelope:** `{ success: true, data, meta? }`. Errors use `{ success: false, error: { code, message, details? } }`, with codes such as `VALIDATION_ERROR`, `INSUFFICIENT_STOCK`, `INVALID_TRANSITION` and `DATABASE_UNAVAILABLE`.
- **Response cache (Redis, cache-aside):**
  - Public catalogue reads (product list and detail, reviews, categories, v2 listing) are cached for `CACHE_TTL_SECONDS` (default 60).
  - Every response says `X-Cache: HIT | MISS | BYPASS`.
  - Keys normalise query-parameter order and keep v1 and v2 separate.
  - Product and review writes, orders and cancellations invalidate the whole catalogue in O(1) by bumping a version counter.
  - The cache is shared by all replicas: a MISS on server-2 is followed by a HIT on server-3.
  - If Redis is down, responses are `BYPASS` and the API keeps working.
- **Orders:** placed in one transaction. Each line reserves stock with a *conditional* decrement (`stock >= qty`), so concurrent buyers can never oversell. If any line lacks stock, the whole order rolls back.
- **Order lifecycle:** `PENDING → PAID → SHIPPED → DELIVERED`; `PENDING|PAID → CANCELLED` restocks. Customers can only cancel their own pending orders.
- **Auth:** HS256 access tokens (15 min). Refresh tokens are random, stored only as SHA-256 hashes, rotated on every use, and revoked on logout. Login gives the same error for unknown emails and wrong passwords.
- **Replica-friendly:**
  - Every response carries `x-served-by`.
  - Uploads go to a shared volume.
  - The database client is lazy, so `/health` and the failure simulation keep working even when Postgres is down; data endpoints then return 503.
- **Realtime fan-out:** events happen on whichever replica handled a request, but clients are connected to arbitrary replicas. A bus on Redis pub/sub, with an in-process fallback, delivers every event to every replica.
  - **Ticker:** one replica produces ticks at a time. Replicas compete for a Redis lease; if the leader dies, another takes over within a few intervals and continues from shared state.
  - **WebSocket protocol:** messages are `welcome`, `tick`, `{type:"ping"}` → `pong`, and `{type:"subscribe", symbols:[...]}`. The server pings to detect dead connections.
- **Order stream auth:** a browser `EventSource` can't send headers, so clients swap their access token for a **single-use, 60-second ticket** (`POST /api/orders/stream-ticket`, stored in Redis) and open `/api/orders/stream?ticket=…`. Bearer tokens also work. Admins receive every order, customers only their own.
- **Webhooks:**
  - Signed like Stripe's: `X-Nexus-Signature: t=<unix>,v1=<HMAC-SHA256(secret, "<t>.<raw body>")>`. The HMAC covers the raw bytes and uses a timing-safe comparison, with a 5-minute replay window.
  - The event id is written to `webhook_events` before processing, so concurrent redeliveries are applied once.
  - `payment.succeeded` → PAID; `payment.failed` → CANCELLED and restocked.
  - Business no-ops return 200; infrastructure errors return 5xx so the provider retries.
  - `scripts/send-webhook.mjs` signs and sends test events.
- **Jobs:**
  - Each replica runs a BullMQ worker, so a report accepted by server-1 may be processed by server-2 and polled through server-3. Job state lives in Redis.
  - Responses report `requestedVia` and `processedBy`.
  - Redis runs with `noeviction` because BullMQ requires it.
- **GraphQL:** resolvers are lazy (nested fields are only queried when selected), `first` is capped at 50. Two validation rules reject queries deeper than 6 levels and queries whose estimated cost (fields × list fan-out, aliases included) exceeds 2000, with error code `QUERY_TOO_EXPENSIVE`. `me` and `user` follow the REST RBAC rules.
- The **failure/latency simulation** (`/_simulation`) is internal. The load balancer blocks it from the public internet.

---

## 6. Dashboard (frontend)

Next.js 16 (App Router) · React 19 · Tailwind CSS 4 · Recharts.

| Page | What it does |
|---|---|
| Overview | KPIs, success rate, circuit and draining alerts, recent activity, test-request button |
| Servers | Add, edit or remove backends; enable, disable, drain; reset circuits; simulate latency or failures |
| Routing | Rule table with priorities, add/edit/delete/reorder, canary releases (group and weight slider), backend groups |
| Algorithms | Strategy catalogue and live hot-switching |
| Traffic Control | Redis/instance status, live price ticker over a WebSocket proxied by the LB (serving replica and tick producer), open stream counts, cluster-wide rate-limit policy editor, limiter stats, cache hit rate, live cluster event feed |
| Load Testing | Configure and run concurrent load tests; live progress; p50/p95/p99; history |
| Analytics | Throughput and latency time series, distribution, per-server comparison |
| Requests Log | Paginated, filterable request history with detail view; page 1 updates live |
| Activity | Admin audit log: outcome, actor, replica, field-level before/after for every configuration change; filters and cursor paging |

The browser talks only to the Next.js **BFF** (`/api/*`). The BFF adds the admin key on the server, so it never reaches the client bundle, and it streams Server-Sent Events through unbuffered.

**No polling:** the dashboard layout opens one `EventSource` (`/api/dashboard/stream`), and every page reads its data from it. In the network tab, the stream is the only request while you browse. Pages can pause live updates (freezing the view), and actions fetch once for instant feedback.

---

## 7. Configuration

Root `.env` (used by Compose; see `.env.example`):

| Variable | Purpose |
|---|---|
| `ADMIN_API_KEY` | Required. Protects load-balancer mutations; the BFF uses it server-side. |
| `POSTGRES_PASSWORD` | Also used by the load balancers' `LB_DATABASE_URL` (set by compose). |
| `AFFINITY_SECRET` | HMAC secret for sticky-session cookies. Falls back to `ADMIN_API_KEY`. |
| `JWT_SECRET` | Required. Signs Shop API access tokens. |
| `WEBHOOK_SECRET` | Required. HMAC secret for payment webhooks (also read by `scripts/send-webhook.mjs`). |
| `POSTGRES_PASSWORD`, `POSTGRES_PORT` | Database credentials and published host port (default 5433) |
| `REDIS_PORT` | Published Redis host port (default 6380) |
| `RATE_LIMIT_ENABLED`, `RATE_LIMIT_CAPACITY`, `RATE_LIMIT_REFILL_PER_SEC` | Initial rate-limit policy (`true`, `200`, `100`) |
| `CACHE_TTL_SECONDS` | Backend response cache TTL (default 60) |
| `LB_PORT`, `LB2_PORT`, `FRONTEND_PORT` | Published host ports (defaults 9000, 9001 and 3000) |

<details>
<summary>Load balancer tuning variables</summary>

| Variable | Default |
|---|---|
| `BACKEND_SERVERS` | `server-1:localhost:8001,...` (format `id:host:port`). With a control-plane database, only used to seed it on first boot. |
| `ALLOWED_BACKEND_HOSTS` | `localhost,127.0.0.1,::1` |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:3000,...` |
| `HEALTH_CHECK_INTERVAL_MS` / `HEALTH_CHECK_TIMEOUT_MS` | `5000` / `2000` |
| `PROXY_TIMEOUT_MS`, `PROXY_MAX_RETRIES` | `10000`, `2` |
| `PROXY_MAX_BODY_BYTES`, `PROXY_REPLAY_BUFFER_BYTES` | `10485760` (10 MB), `1048576` (1 MB) |
| `PROXY_RETRYABLE_STATUS_CODES` | `502,503` |
| `CB_FAILURE_THRESHOLD`, `CB_OPEN_DURATION_MS`, `CB_RECOVERY_SUCCESS_THRESHOLD`, `CB_COUNT_5XX` | `5`, `10000`, `2`, `true` |
| `REQUEST_HISTORY_LIMIT` | `100` |
| `LOAD_TEST_MAX_REQUESTS`, `LOAD_TEST_MAX_CONCURRENCY` | `100000`, `500` |
| `SHUTDOWN_DEADLINE_MS` | `10000` |
| `HEALTH_CHECK_FALL`, `HEALTH_CHECK_RISE` | `3`, `2` |
| `LB_DATABASE_URL`, `LB_DATABASE_SCHEMA`, `LB_DATABASE_CONNECT_TIMEOUT_MS` | unset (in-memory configuration), `lb_config`, `30000` |
| `DASHBOARD_STREAM_INTERVAL_MS` | `1000` |
| `REDIS_URL`, `REDIS_KEY_PREFIX` | unset (per-instance mode), `nexus:lb:` |
| `LB_INSTANCE_ID` | hostname |
| `RATE_LIMIT_ENABLED`, `RATE_LIMIT_CAPACITY`, `RATE_LIMIT_REFILL_PER_SEC` | `true`, `200`, `100` |

</details>

<details>
<summary>Backend variables</summary>

| Variable | Default |
|---|---|
| `PORT`, `SERVER_ID` (or `--port`, `--id`) | `8001`, `server-<port>` |
| `DATABASE_URL` | unset → data endpoints return 503 |
| `JWT_SECRET` | dev default; **required** in production |
| `JWT_ACCESS_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS` | `900`, `7` |
| `REDIS_URL`, `CACHE_TTL_SECONDS` | unset → `X-Cache: BYPASS`, local-only realtime, no jobs; `60` |
| `WEBHOOK_SECRET`, `WEBHOOK_TOLERANCE_SECONDS` | dev default (**required** in production); `300` |
| `TICKER_INTERVAL_MS`, `JOBS_ENABLED` | `1000`, `true` |
| `UPLOAD_DIR`, `LOG_LEVEL`, `RESPONSE_DELAY` | `uploads`, `info`, `0` |

</details>

---

## 8. Testing

| Suite | Command | Covers |
|---|---|---|
| LB unit tests (81) | `npm run test:unit-all` | Strategies, routing, affinity and canary splits, circuit breaker (including a regression test for a stuck HALF_OPEN breaker), retries, draining, shutdown, load engine, rate limiter and event bus (Redis tests run when `localhost:6380` is reachable, otherwise skipped), the proxy data path against in-process backends (body replay, 413, 502/503 retries, SSE, mid-stream failure, WebSocket tunnelling), health rise/fall thresholds, and the control plane against Postgres in a throwaway schema (seed-once, write-before-response with audit rows, restart reload, replica diffs that keep runtime state, audit paging, the dashboard stream, and revert + 503 during a database outage; skipped without Postgres) |
| Integration (21) | `npm run test:integration` | Spawns 3 backends (on Redis DB 3, job worker off, so a running compose stack is unaffected) and the LB: distribution, failover, recovery, proxying, security hardening, algorithm switching, load tests, retries, routing, sticky sessions, rate limiting, 90/10 canary over 1000 requests, WebSocket and SSE end to end |
| Shop API (69) | `npm run test:backend` | Auth, RBAC, catalogue filters, v2 versioning, uploads, reviews, transactional and concurrent orders, order state machine, caching, WebSocket/SSE realtime with stream tickets, signed idempotent webhooks, BullMQ jobs, GraphQL (RBAC, depth and cost limits). Needs Postgres and Redis (`docker compose up -d postgres redis`). |
| Compose smoke | `npm run docker:smoke` | Against the running stack: BFF, rotation, stop and recover a backend |
| Frontend | `cd frontend && npx eslint src && npx tsc --noEmit` | Lint and types |

The integration suite uses ports 8001–8003 and 9000. It refuses to start if they are busy (stop the compose load balancer first). It only ever kills processes it started itself.

---

## 9. Local development without Docker

```bash
docker compose up -d postgres redis            # database + cache only
cd backend-server && npm ci && npm run db:migrate && npm run db:seed
npm run build && npm run start:1               # repeat with start:2 / start:3 in other terminals
cd ../load-balancer && npm ci && ADMIN_API_KEY=dev-key REDIS_URL=redis://localhost:6380/0 npm start   # bash
#   PowerShell: $env:ADMIN_API_KEY="dev-key"; $env:REDIS_URL="redis://localhost:6380/0"; npm start
#   (REDIS_URL is optional; without it rate limits and events are per instance)
cd ../frontend && npm ci && npm run dev        # set ADMIN_API_KEY=dev-key in frontend/.env.local
```

---

## 10. Project structure

```text
.
├── docker-compose.yml          # full stack: postgres, redis, migrate job, 3 backends, LB (+ lb-2 with --profile ha), dashboard
├── .env.example
├── load-balancer/              # L7 proxy + management API (Node.js, ESM)
│   └── src/
│       ├── proxy/              # streaming reverse proxy, body replay, WebSocket upgrades, stream registry
│       ├── strategies/         # 8 algorithms + strategy manager
│       ├── routing/            # rule engine, backend groups, HMAC session affinity
│       ├── core/               # server pool, circuit breaker, shutdown manager
│       ├── services/           # health checker, metrics, load-test engine, redis client, rate limiter, event bus,
│       │                       #   control plane (Postgres + audit log), dashboard SSE stream
│       ├── controllers/ routes/ middleware/ utils/   # API, auth, CORS, SSRF, path guard
│       └── config/servers.js   # all tunables from env
├── backend-server/             # Shop API (TypeScript)
│   ├── prisma/                 # schema + migrations
│   ├── src/
│   │   ├── modules/            # auth, users, categories, products (+reviews, v2), orders, realtime, webhooks, jobs, graphql, system
│   │   ├── realtime/           # cross-replica bus, leader-elected ticker, WebSocket server, SSE, stream tickets
│   │   ├── middleware/         # auth guards, simulation, request context, error handler
│   │   ├── lib/                # prisma, redis cache, logger, tokens, http helpers, zod
│   │   ├── docs/openapi.ts     # OpenAPI 3.1 from Zod schemas
│   │   └── db/seed.ts
│   └── tests/                  # Vitest + Supertest
├── frontend/                   # Next.js dashboard + BFF (src/app/api/[...path])
├── tests/                      # LB unit + end-to-end integration tests
├── scripts/                    # compose-smoke.mjs, send-webhook.mjs
├── infra/postgres/init.sql     # creates the test database
└── docs/                       # audit, execution plan and phase reports
```

---

## 11. Roadmap & status

The full plan, with the reasoning behind each phase, is in [`docs/AUDIT_AND_EXECUTION_PLAN.md`](docs/AUDIT_AND_EXECUTION_PLAN.md).

| Phase | Scope | Status |
|---|---|---|
| Steps 0–4 | Proxy, algorithms, load testing, reliability, routing, security, dashboard | ✅ Done |
| 0 | Baseline fixes: circuit-breaker probe leak, 5xx-aware breaker, dynamic metrics, live status in the UI, lint, portable tests | ✅ Done |
| 1 | Docker images, compose stack, health-gated startup, smoke test | ✅ Done |
| 2 | TypeScript Shop API, Postgres/Prisma, auth, orders, OpenAPI, 38 API tests | ✅ Done |
| 3 | Redis: response caching (`X-Cache`), distributed rate limiting, cluster events, second LB replica | ✅ Done |
| 4 | WebSocket/SSE proxying, B4/B6 fixes, canary weights; WebSocket, SSE, GraphQL, webhook and job APIs | ✅ Done |
| 5 | Persistent control plane, admin audit log + Activity page, SSE dashboard feed (no polling), health thresholds | ✅ Done |
| 6 | Dashboard redesign: design system, live topology view, chaos panel | ⏳ Next |
| 7 | Observability: Prometheus, Grafana, structured logs, tracing, k6 benchmarks | Planned |
| 8 | Dashboard auth/RBAC, CI pipeline, final docs | Planned |

### Known limitations (tracked in the plan)

- **No dashboard login yet:** anyone who can open the dashboard has admin rights through the BFF. Run it locally only until Phase 8.
- **Metrics and the request log are per instance and in memory:** they reset on restart (Phase 7 moves metrics to Prometheus). Configuration and load-test history persist.
- **Admin API shares the proxy port:** the management API is on `:9000` next to the proxied traffic (planned S6 split to a separate admin port, together with dashboard auth in Phase 8).
- **Proxied SSE streams share the keep-alive agent:** each open stream holds one of a backend's pooled sockets. Many concurrent streams to one backend can delay its ordinary requests (Phase 5).
- **No HTTP/2 or TLS termination at the LB:** HTTP/1.1 (with WebSocket and SSE) only. TLS is expected in front of it.
