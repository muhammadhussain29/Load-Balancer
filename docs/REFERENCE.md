# Technical reference

How each part of Nexus works, every setting, and what each test suite covers. For an introduction, start with the [README](../README.md); for diagrams, see [ARCHITECTURE.md](../ARCHITECTURE.md).

1. [Load balancer in depth](#1-load-balancer-in-depth)
2. [Shop API (backend)](#2-shop-api-backend)
3. [Dashboard (frontend)](#3-dashboard-frontend)
4. [Configuration](#4-configuration)
5. [Testing](#5-testing)

---

## 1. Load balancer in depth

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
  - Each retry waits a jittered backoff (`PROXY_RETRY_BACKOFF_MS` × attempt × 0.5–1.5) and is dropped if the client has gone.
  - A **retry budget** (per load-balancer instance, across all backends) caps retries at `PROXY_RETRY_BUDGET_RATIO` (20 %) of the requests in a 10 s window, plus a floor of 10. When every backend fails, they therefore receive at most ~1.2× the traffic, not 3×. Budget status is in `/overview` and `/system`.
  - Connection-refused failures are retried for any method.
  - Failures after the connection opened, and upstream `502`/`503` (`PROXY_RETRYABLE_STATUS_CODES`), are retried only for idempotent methods.
  - Nothing is retried once response headers have been sent, or when the request body was too large to keep for replay.
- **Request bodies:** streamed upstream with backpressure while up to `PROXY_REPLAY_BUFFER_BYTES` (1 MB) is kept for replay. Larger bodies stream through but are never retried. Bodies over `PROXY_MAX_BODY_BYTES` (10 MB) are rejected with 413, whether declared or chunked.
- **Streaming:**
  - **WebSocket upgrades** pass the same gates as HTTP: shutdown, internal-path block, rate limit, routing and affinity, circuit breaker, handshake retries. The sockets are then tunnelled.
  - **Server-Sent Events** are flushed immediately and exempt from idle timeouts. Requests that send `Accept: text/event-stream` (as `EventSource` does) use a separate socket pool (`PROXY_MAX_STREAM_SOCKETS`), so open streams can't take a backend's pooled keep-alive sockets. Streams requested without that header use the normal pool.
  - A backend dying mid-response closes the client connection instead of hanging it.
  - Long-lived streams are counted separately from active requests, so they don't block draining, and shutdown closes them at once.
- **Health checks:** `GET /health` on every backend at a fixed interval.
  - A server leaves rotation after `HEALTH_CHECK_FALL` (3) consecutive failed probes and returns after `HEALTH_CHECK_RISE` (2) successful ones, so one lost probe doesn't flap it.
  - With compose's 3 s interval, a dead backend leaves rotation after about 9 s; the circuit breaker and retries cover the gap. A recovered one returns after about 6 s.
  - The first probe of a new server, and the probe after an admin toggles simulated failure, decide immediately.
  - Every probe records its latency and, on failure, the reason (`timeout after 2000ms`, `ECONNREFUSED`, `HTTP 503`, `invalid health response body`, ...). Each transition is stored with its reason (`health_events`) and shown on the **Health** page.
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
- **What is not stored as configuration:** runtime state, meaning health, circuit breakers, in-flight counts, draining and simulations. Their *history* is stored separately (below).
- **History (migration v2):**
  - `request_log`: one row per proxied request, written in batched multi-row inserts every second from a bounded in-memory queue (`REQUEST_LOG_MAX_QUEUE`, overflow dropped and counted). Never on the request path. Load-test traffic is excluded (it is counted in the rollups).
  - `metrics_minute`: per-minute, per-server, per-replica totals (requests, errors, load-test requests, latency sum and max), merged additively. Feeds the Analytics "Stored traffic history" chart.
  - `health_events`: every health transition with reason and probe latency.
  - Retention (`REQUEST_LOG_RETENTION_DAYS` 7, `HEALTH_HISTORY_RETENTION_DAYS` 30, `METRICS_RETENTION_DAYS` 30) is enforced hourly by one replica at a time (advisory lock).
  - `users`: dashboard accounts (see Security).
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
- **Unauthorised attempts:** these are rejected (401/403) by the auth middleware before reaching the write queue. At most 10 per minute are stored, without request bodies, and the rest are counted.
- **Audit log:** each admin request stores:
  - the actor: the dashboard user's name, or `api-key` / `api-key:<x-admin-actor>` for automation; sign-ins and failed sign-ins are recorded too; password fields are stored as `[redacted]`
  - the client IP
  - the replica, route, target, HTTP status and outcome (`success` / `failed` / `denied`)
  - before/after values for every changed entity.

  Rejected and unauthorised attempts are recorded too.
- **`BACKEND_SERVERS` only seeds an empty store.** After the first boot, the stored servers win. Change servers on the Servers page. Starting over with `docker compose exec postgres psql -U nexus -d nexus -c "DROP SCHEMA lb_config CASCADE"` (then restart the load balancers) **permanently deletes the stored configuration, dashboard accounts, audit log, load-test results and all request and health history**. Back it up first with `pg_dump -n lb_config`.
- **Without `LB_DATABASE_URL`**, or when Postgres is unreachable for `LB_DATABASE_CONNECT_TIMEOUT_MS` at boot, everything runs in memory (local development). With `NODE_ENV=production` the load balancer instead **refuses to start** with a message naming the problem (missing `LB_DATABASE_URL`, unreachable database, missing `SESSION_SECRET`, short `ADMIN_API_KEY`, simulation without a token), unless `LB_ALLOW_IN_MEMORY_CONFIG=true`; compose's restart policy retries once Postgres is back. The audit log then keeps the last 500 entries. Status is reported as `persistence` in `/overview` and `/cluster`.

### Live dashboard feed (`GET /api/dashboard/stream`)

- **What it sends:** Server-Sent Events, one event per topic: `overview`, `servers`, `metrics`, `requests` (newest 25), `events`, `cluster`, `rate_limit`, `load_test`.
- **When:**
  - A client gets every topic when it connects, and again after any reconnect.
  - After that, topics are sampled every `DASHBOARD_STREAM_INTERVAL_MS` (1 s), and a topic is sent only when its content changed. An idle cluster sends only 15-second heartbeats.
- **Cost:** sampling is shared by all clients and stops when the last one disconnects. Shutdown closes the streams immediately.
- **Fallback:** `GET /api/dashboard/snapshot` returns all topics at once. After three failed stream connections the dashboard polls it every 5 s (the header shows **Polling**) until the stream works again. Before each reconnect it checks the session, so an expired session leads to the sign-in page rather than endless retries.

### Management plane, authentication and roles

- **Separate listener:** with `ADMIN_PORT` set (compose: 9100, bound to 127.0.0.1), the management API is served only there; the public port answers 404 for `/api/dashboard/*`. Without `ADMIN_PORT` (local development, tests) both share one port.
- **Credentials on every request**, reads and the live stream included (`MANAGEMENT_READ_AUTH`, default true). Two kinds:
  - **Admin API key** (`x-api-key`, `Authorization: ApiKey …`, or a bearer value without a dot) for automation. Full admin rights. An optional `x-admin-actor` names the caller in the audit log.
  - **Dashboard session token** (`Authorization: Bearer <token>`), issued by `POST /auth/login`. HMAC-SHA256 signed with `SESSION_SECRET`, expires after `SESSION_TTL_SECONDS` (8 h), and carries the user's token version: changing a password or role, or deleting the user, revokes every older token.
- **Roles:** `admin` (everything) and `viewer` (reads only; any change gets 403). Users live in `lb_config.users` with scrypt hashes; the first admin is created once from `DASHBOARD_ADMIN_PASSWORD`. Unknown users and wrong passwords take the same time and get the same answer; `LOGIN_MAX_FAILURES` (5) failures from one client lock that user out for that client for `LOGIN_LOCKOUT_SECONDS` (15 min). The last admin can be neither deleted nor demoted.
- **Dashboard flow:** the browser never holds a token. Next.js route handlers verify credentials with the load balancer and keep the token in an HttpOnly, SameSite=Strict cookie (`COOKIE_SECURE=true` behind HTTPS). The catch-all BFF checks the session itself, forwards it as a bearer token with an allowlist of headers (never browser cookies), rejects cross-site mutations (Origin / Sec-Fetch-Site), and clears the cookie on 401. `proxy.ts` (Next 16's middleware) redirects pages to `/login` without a session.
- `GET /api/dashboard/health` is the only unauthenticated endpoint (`{"status":"ok"}`, 503 while draining); container health checks use it.

### Management API (`/api/dashboard`)

Complete reference with request bodies and status codes: [API.md](API.md).

| Method & path | Purpose |
|---|---|
| `POST /auth/login`, `GET /auth/me`, `POST /auth/password` | Sign in (returns a session token), current identity, change own password |
| `GET\|POST /users`, `PUT\|DELETE /users/:username` | Dashboard accounts (admin only) |
| `GET /overview`, `/servers`, `/metrics`, `/requests?page&limit&method&status&serverId&search` | Live telemetry (this instance) |
| `GET /request-log?limit&before&status&method&serverId&search&from&to` | Stored request log (all replicas, keyset paging) |
| `GET /metrics/history?minutes` | Stored per-minute/per-hour traffic (5 min to 7 days) |
| `GET /health-history?serverId&limit` | Stored health transitions with reasons |
| `GET /system` | Effective configuration, security posture (secrets shown only as configured / not), persistence and history status |
| `POST /servers`, `PUT /servers/:id`, `DELETE /servers/:id?drainFirst=true` | Fleet management (SSRF-validated) |
| `POST /servers/:id/enable\|disable\|drain\|undrain\|circuit-breaker/reset` | Server state |
| `GET\|POST /servers/:id/simulation` | Latency, failure rate, fail-all, outage (`state: normal\|failed\|down`); 403 when simulation is disabled |
| `GET\|PUT /algorithm` | Read or switch the strategy |
| `GET\|PUT /rate-limit` | Rate-limit policy and limiter stats (PUT applies cluster-wide) |
| `GET\|POST /routes`, `PUT\|DELETE /routes/:id`, `POST /routes/reorder` | Routing rules (optional `canary: { enabled, targetGroup, weight }`) |
| `GET\|POST /backend-groups`, `PUT\|DELETE /backend-groups/:name` | Backend groups |
| `GET\|POST /load-tests`, `GET /load-tests/active`, `GET /load-tests/:id`, `POST /load-tests/:id/stop` | Load testing (targets only this load balancer) |
| `GET /events?limit&type` | Cluster event feed (type prefix filter, e.g. `server`, `circuit`, `admin`) |
| `GET /cluster` | Instance id, Redis status, limiter backend, persistence status |
| `GET /stream`, `GET /snapshot` | Live dashboard feed (SSE) and its one-shot polling equivalent |
| `GET /audit?limit&before&outcome&entity` | Admin audit log, newest first, cursor pagination (`before` = last id) |

---

## 2. Shop API (backend)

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
- The **failure simulation** (`/_simulation`) is internal: the load balancer blocks it from the public internet, it is disabled unless `SIMULATION_ENABLED` (default: on outside production; compose enables it explicitly), and with `SIMULATION_TOKEN` set it requires `x-simulation-token`. Modes: latency (`delay`), intermittent failures (`failure_rate`, %, health checks keep passing), fail-all (`failed`, health included) and outage (`down`: connections reset). The `?delay=` override works only while simulation is enabled.

---

## 3. Dashboard (frontend)

Next.js 16 (App Router) · React 19 · Tailwind CSS 4 · Recharts.

| Page | What it does |
|---|---|
| Sign-in | Username/password; lockout message; returns to the page you came from |
| Overview | KPIs, success rate, circuit and draining alerts, recent activity, test-request button |
| Servers | Add, edit or remove backends; enable, disable, drain; reset circuits; simulate latency or failures |
| Health | Probe settings; per server: last probe and latency, streak, average response, circuit state, last failure reason; stored transition log (all replicas) |
| Failure Simulation | Per server: latency, failure rate, fail-all, take down (confirmed), recover; recover all; disabled notice; viewers read-only |
| Routing | Rule table with priorities, add/edit/delete/reorder, canary releases (group and weight slider), backend groups |
| Algorithms | Strategy catalogue and live hot-switching |
| Traffic Control | Redis/instance status, live price ticker over a WebSocket proxied by the LB (serving replica and tick producer), open stream counts, cluster-wide rate-limit policy editor, limiter stats, cache hit rate, live cluster event feed |
| Load Testing | Configure and run concurrent load tests; live progress; p50/p95/p99; history |
| Analytics | Throughput and latency time series, distribution, per-server comparison; stored traffic history (1 h, 6 h, 24 h, 7 d) |
| Requests Log | Live window: paginated, filterable, detail view, page 1 updates live. Stored history: Postgres, filters, "load older" paging |
| Activity | Admin audit log: outcome, actor, replica, field-level before/after for every configuration change; filters and cursor paging |
| Security | Change your password; manage accounts and roles (admins); credential and protection status (never secret values) |
| System | Effective configuration, persistence and history status, instance info (read-only) |

The browser talks only to the Next.js **BFF** (`/api/*`). It forwards the signed-in user's session (from the HttpOnly cookie) to the management port, so no shared secret exists in the frontend at all, and it streams Server-Sent Events through unbuffered. Viewers see a read-only banner.

**No polling:** the dashboard layout opens one `EventSource` (`/api/dashboard/stream`), and every page reads its data from it. In the network tab, the stream is the only request while you browse. Pages can pause live updates (freezing the view), and actions fetch once for instant feedback.

---

## 4. Configuration

Root `.env` (used by Compose; see `.env.example`):

| Variable | Purpose |
|---|---|
| `ADMIN_API_KEY` | Required (16+ characters). Management API key for automation and scripts; the dashboard does not use it. |
| `SESSION_SECRET` | Required. Signs dashboard session tokens (shared by LB replicas). |
| `DASHBOARD_ADMIN_PASSWORD`, `DASHBOARD_ADMIN_USERNAME` | First dashboard administrator (10+ characters; username default `admin`), created once when no account exists. |
| `SIMULATION_ENABLED`, `SIMULATION_TOKEN` | Failure simulation switch (compose default `true`) and the LB-to-backend token (required by compose). |
| `LB_ADMIN_PORT`, `LB2_ADMIN_PORT` | Published management ports on 127.0.0.1 (defaults 9100, 9101) |
| `COOKIE_SECURE` | `true` when the dashboard is served over HTTPS |
| `AFFINITY_SECRET` | HMAC secret for sticky-session cookies. Falls back to `ADMIN_API_KEY`. |
| `JWT_SECRET` | Required. Signs Shop API access tokens. |
| `WEBHOOK_SECRET` | Required. HMAC secret for payment webhooks (also read by `scripts/send-webhook.mjs`). |
| `POSTGRES_PASSWORD`, `POSTGRES_PORT` | Database password (required, URL-safe characters; applied when the volume is first created; also used by the load balancers' `LB_DATABASE_URL`) and published host port (default 5433) |
| `SEED_ADMIN_PASSWORD`, `SEED_CUSTOMER_PASSWORD` | Passwords of the seeded Shop API demo accounts. Empty: random, printed once in the `backend-migrate` log. |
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
| `ADMIN_PORT` | unset (management API on the proxy port); compose `9100` |
| `SESSION_TTL_SECONDS`, `MANAGEMENT_READ_AUTH` | `28800`, `true` |
| `LOGIN_MAX_FAILURES`, `LOGIN_LOCKOUT_SECONDS` | `5`, `900` |
| `PROXY_RETRY_BACKOFF_MS`, `PROXY_RETRY_BUDGET_RATIO`, `PROXY_RETRY_BUDGET_MIN`, `PROXY_RETRY_BUDGET_WINDOW_MS` | `25`, `0.2`, `10`, `10000` |
| `PROXY_MAX_STREAM_SOCKETS` | `1000` (separate pool for proxied event streams) |
| `REQUEST_LOG_PERSIST`, `REQUEST_LOG_FLUSH_MS`, `REQUEST_LOG_MAX_QUEUE` | `true`, `1000`, `5000` |
| `REQUEST_LOG_RETENTION_DAYS`, `HEALTH_HISTORY_RETENTION_DAYS`, `METRICS_RETENTION_DAYS` | `7`, `30`, `30` |
| `LB_ALLOW_IN_MEMORY_CONFIG` | `false`; `true` lets a production LB run without its database |
| `SIMULATION_ENABLED`, `SIMULATION_TOKEN` | `true` outside production, `false` in production; unset |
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
| `SIMULATION_ENABLED`, `SIMULATION_TOKEN` | `true` outside production; unset (no token required) |

</details>

---

## 5. Testing

| Suite | Command | Covers |
|---|---|---|
| LB unit tests (103) | `npm run test:unit-all` | Strategies, routing, affinity and canary splits, circuit breaker, retries, draining, shutdown, load engine, rate limiter and event bus (Redis tests skipped without `localhost:6380`), the proxy data path against in-process backends (body replay, 413, 502/503 retries, SSE incl. its separate socket pool, mid-stream failure, WebSocket tunnelling), health thresholds, the control plane against Postgres (throwaway schema), and the **security & history suite**: authentication, roles, lockout, session revocation, plane separation, secret redaction, DNS-rebinding protection, rule-id validation, simulation gating, production checks, retry budget under a failing cluster, batched request log, rollups, health history, bounded queue and pruning. Database tests are skipped without Postgres. |
| Integration (21) | `npm run test:integration` | Spawns 3 backends and the LB: distribution, failover, recovery, proxying, security hardening (incl. unauthenticated reads → 401), algorithm switching, load tests, retries, routing, sticky sessions, rate limiting, 90/10 canary over 1000 requests, WebSocket and SSE end to end |
| Shop API (71) | `npm run test:backend` | Auth, RBAC, catalogue, versioning, uploads, reviews, transactional and concurrent orders, caching, realtime, webhooks, jobs, GraphQL, failure simulation modes. Needs Postgres and Redis (`docker compose up -d postgres redis`). Set `TEST_DATABASE_URL=postgresql://nexus:<POSTGRES_PASSWORD>@localhost:5433/nexus_test` to match your password. |
| Frontend (17) | `cd frontend && npm test` | Vitest + Testing Library (jsdom, mocked EventSource): live stream (topics, reconnect, expired session, polling fallback), sign-in form, server form validation, failure simulation page, security page |
| Compose smoke (15 checks) | `npm run docker:smoke` | Against the running stack: plane separation, credentials, sign-in, cross-site guard, rotation, backend stop/recover, simulation, stored request log |
| Load suite | `npm run test:load-suite [requests] [concurrency]` | Against the running stack: all 8 algorithms under load, then a backend failing 30 % with 500 (not retried; the circuit breaker opens only when 5 failures happen in a row, so results vary between runs) and with 503 (retried); restores the algorithm and simulations afterwards |
| Static checks | `cd frontend && npx tsc --noEmit && npx eslint && npx next build`; `cd backend-server && npx tsc --noEmit` | Types, lint, production build |

The integration suite uses ports 8001–8003 and 9000. It refuses to start if they are busy (stop the compose load balancers and frontend first: `docker compose --profile ha stop load-balancer load-balancer-2 frontend`). It only ever kills processes it started itself. Latest results: [FINAL_TEST_RESULTS.md](../FINAL_TEST_RESULTS.md).
