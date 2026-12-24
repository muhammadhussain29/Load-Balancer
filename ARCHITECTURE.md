# Architecture

Nexus is a Layer 7 HTTP load balancer written from scratch in Node.js. It sits in front of three replicas of a TypeScript e-commerce API and is operated through a Next.js dashboard. This document describes the components, how a request travels through the system, how state is shared and persisted, and how the management plane is secured.

---

## 1. System context

```text
                                  ┌────────────────────────────────────────────┐
   Operator's browser ──────────► │ frontend (Next.js 16)                 :3000│
   (signs in)                     │  /login, dashboard pages                   │
                                  │  proxy.ts: pages need a session cookie     │
                                  │  /api/auth/*: sign-in, sign-out, me, pwd   │
                                  │  /api/*  BFF: session → Bearer token       │
                                  └──────────────────────┬─────────────────────┘
                                                         │ management API
                                                         │ (internal network)
                                                         ▼
   API clients ─────────────────► ┌────────────────────────────────────────────┐
   (curl, browsers, k6, ...)      │ load-balancer (Node.js)                    │
            data plane  :9000 ──► │  proxy app: rate limit → routing → strategy│
                                  │             → retries/breaker → stream     │
   automation (API key) ────────► │  admin app (:9100, 127.0.0.1 only):        │
                                  │   auth (key / session, roles) → controllers│
                                  │   control plane, user store, history store │
                                  └───┬───────────────┬───────────────┬────────┘
                                      │               │               │
                    keep-alive pool   ▼               ▼               ▼
                    (+ stream pool) backend-1     backend-2     backend-3   (same image,
                                    server-1      server-2      server-3     SERVER_ID differs)
                                      │               │               │
              ┌───────────────────────┴───────┬───────┴───────────────┘
              ▼                               ▼
   ┌───────────────────────────┐   ┌──────────────────────────────┐
   │ Postgres 17               │   │ Redis 7                      │
   │  public: shop data        │   │  response cache (backends)   │
   │  lb_config: servers,      │   │  rate-limit buckets (LB)     │
   │   groups, rules, settings,│   │  pub/sub: LB events,         │
   │   users, audit_log,       │   │   config.changed,            │
   │   load_tests, request_log,│   │   users.changed; realtime    │
   │   health_events,          │   │  BullMQ jobs, ticker lease   │
   │   metrics_minute          │   └──────────────────────────────┘
   └───────────────────────────┘
        ▲ optional second LB replica (lb-2, :9001 / :9101) shares Postgres and Redis
```

| Component | Technology | Responsibility |
|---|---|---|
| `load-balancer/` | Node.js 22, `node:http`, Express 5 (management routing only), `pg`, `ioredis` | Proxy, balancing, routing, resilience, rate limiting, management API, persistence |
| `backend-server/` | TypeScript, Express 5, Prisma 7, Zod, BullMQ | Shop API, realtime (WebSocket, SSE), GraphQL, webhooks, jobs, failure simulation |
| `frontend/` | Next.js 16 App Router, React 19, Tailwind 4, Recharts | Dashboard, sign-in, BFF |
| Postgres | 17 | Shop data and the LB control plane (schema `lb_config`) |
| Redis | 7, `noeviction` | Cache, rate limits, pub/sub, jobs |

---

## 2. Load balancer internals

```text
load-balancer/src
├── server.js              boot: config checks → control plane → users → history → listeners
├── app.js                 createApp({ role: "proxy" | "admin" | "combined" })
├── proxy/
│   ├── proxyHandler.js    streaming proxy, retries, breaker accounting, body replay
│   ├── retryBudget.js     sliding-window retry budget + jittered backoff
│   ├── upgradeHandler.js  WebSocket upgrades (same gates as HTTP)
│   └── streamRegistry.js  open SSE / WebSocket / dashboard streams
├── strategies/            8 algorithms behind strategyManager
├── routing/               rule engine, backend groups, canary, HMAC affinity
├── core/                  serverPool (state + health thresholds), circuitBreaker, shutdownManager
├── services/
│   ├── healthChecker.js   active probes (latency + failure reason)
│   ├── controlPlane.js    Postgres config store, migrations, audit log, reconcile
│   ├── userStore.js       dashboard accounts, login lockout, token versions
│   ├── historyStore.js    batched request log, rollups, health events, retention
│   ├── metricsService.js  in-memory live metrics (redacted paths)
│   ├── dashboardStream.js SSE topics for the dashboard (+ snapshot)
│   ├── loadTestEngine.js  built-in load generator
│   ├── rateLimiter.js / eventBus.js / redisClient.js
├── middleware/            auth (key + session + roles), rate limit, CORS, headers, logger
├── controllers/ routes/   management API
└── utils/                 SSRF validator (+ connect-time lookup), redaction, passwords, session tokens
```

### Listeners

- **Proxy app** (`PORT`, 9000): everything is proxied, except `/api/dashboard/*`, which answers 404 when `ADMIN_PORT` is set. No body parsers: request bodies stream to the backend.
- **Admin app** (`ADMIN_PORT`, 9100): only `/api/dashboard/*`, with JSON parsing (1 MB limit). Compose publishes it on 127.0.0.1 only.
- **Combined** (no `ADMIN_PORT`): both on one port, for local development and the test suites.
- Graceful shutdown closes both listeners, closes open streams, flushes the history queue, then drains in-flight requests until the deadline.

---

## 3. Request lifecycle (data plane)

```text
client ──► proxy listener :9000
  1  request id assigned / propagated; in-flight counter (shutdown → 503)
  2  internal path guard: /_simulation and encoded/traversal variants → 403
  3  rate limit: token bucket per client IP (Redis Lua, in-memory fallback) → 429 + Retry-After
     (load-test traffic carries a per-process token: bypasses the limit, flagged "internal")
  4  routing: rules by priority (header → path → host) → backend group (+ canary split)
     sticky cookie (HMAC) pins a server when valid
  5  strategy picks among eligible servers: healthy, enabled, not draining, breaker allows
  6  body: streamed upstream, first 1 MB kept for replay; > 10 MB → 413
  7  connect: keep-alive pool (Accept: text/event-stream: separate pool); safeLookup re-checks the
     resolved IP (metadata / link-local → refused)
  8  failure? connection refused (any method) / 502-503 or reset (idempotent only)
       → jittered backoff (25 ms × attempt × 0.5–1.5) → retry budget check (per instance)
       → another server not yet tried (max 2 retries, overall deadline 10 s)
     circuit breaker records success / failure (5xx-aware)
  9  response streamed back + x-served-by, x-lb-instance, x-target-group,
     x-matched-rule (validated id), x-retry-count, RateLimit-*, x-canary
 10  recorded: live metrics (memory, path redacted) → history queue (batched to Postgres,
     load-test traffic only in rollups)
```

WebSocket upgrades pass the same gates (2–5, 7) and are then tunnelled. SSE responses are flushed immediately and exempt from idle timeouts.

---

## 4. Management request lifecycle

```text
browser ──► Next.js
  proxy.ts:   page without session cookie → 302 /login?next=…
  /api/auth/login: POST {username,password} → LB /auth/login (+ x-client-ip)
                   ← token → Set-Cookie nexus_session (HttpOnly, SameSite=Strict)
  /api/[...path]:  mutation from another site (Origin / Sec-Fetch-Site) → 403
                   no cookie → 401
                   forward allowlisted headers + Authorization: Bearer <token>
                   401 from LB → cookie cleared → client redirects to /login
        │
        ▼
admin listener :9100  /api/dashboard
  1  /health, /auth/login, /auth/password: handled before authentication
  2  managementAuth: Bearer session (HMAC, expiry, token version) or API key
       none/invalid → 401 · viewer + non-GET → 403 · both audited (sampled)
  3  controlPlane.middleware (mutations by admins only):
       serialize → snapshot before → run controller → diff → transaction
       (changed rows + audit row) → respond → publish config.changed
       write fails → revert memory → 503 PERSISTENCE_UNAVAILABLE
  4  controllers
```

---

## 5. State and persistence

| Data | Where | Shared across replicas | Survives restart |
|---|---|---|---|
| Servers, groups, rules, algorithm | `lb_config.servers / backend_groups / routing_rules / settings` | Yes (pub/sub + 30 s reconcile) | Yes |
| Dashboard users | `lb_config.users` (scrypt) | Yes (`users.changed` + 30 s refresh) | Yes |
| Audit log | `lb_config.audit_log` | Yes | Yes |
| Load-test results | `lb_config.load_tests` | Yes | Yes |
| Request log | `lb_config.request_log` (batched, retention 7 d) | Yes | Yes |
| Traffic rollups | `lb_config.metrics_minute` (additive per minute/server/instance, 30 d) | Yes | Yes |
| Health transitions | `lb_config.health_events` (with reasons, 30 d) | Yes | Yes |
| Rate-limit buckets and policy | Redis | Yes | Policy yes, buckets expire |
| Cluster events | Redis pub/sub, last 200 in memory | Yes | No |
| Health, breakers, retry budget, in-flight, draining, simulation | Memory | No (per instance by design) | No |
| Live metrics and request window | Memory | No | No |

**Migrations** run under a Postgres advisory lock and are additive (v1: configuration and audit; v2: users and history tables). **Seeding** from built-in defaults happens once per schema; later boots load the stored configuration, so `BACKEND_SERVERS` only seeds an empty store.

**Write path for history:** `metricsService.recordRequest` (synchronous, O(1)) → `historyStore` queue (bounded at 5,000, overflow dropped and counted) → every second, one `INSERT … SELECT * FROM unnest(...)` per 500 rows. Rollups merge every 10 s with `ON CONFLICT DO UPDATE` (additive), health events are written on each transition, and pruning runs hourly under `pg_try_advisory_xact_lock`, so one replica prunes at a time.

---

## 6. Security model

| Threat | Control |
|---|---|
| Public clients reaching the management API | Separate listener (`ADMIN_PORT`), bound to 127.0.0.1 in compose; the proxy port answers 404 |
| Unauthenticated reads (topology, logs) | Credentials required for every management request, the live stream included |
| Stolen or stale dashboard sessions | HttpOnly SameSite=Strict cookie; 8 h expiry; token version revoked on password/role change and deletion |
| CSRF | SameSite=Strict plus an Origin / Sec-Fetch-Site check on BFF mutations |
| Password guessing | scrypt (N=16384); same response and timing for unknown users; per (user, client) lockout |
| Privilege misuse | Roles: admin, viewer (read-only); last admin protected; every change audited with the real user |
| SSRF via backend registration | Validation at registration (metadata hosts, link-local, prohibited ranges, allowlist) **and** at every connection (`safeLookup`), so DNS rebinding is refused |
| Header injection via rule ids | Ids restricted to `[A-Za-z0-9_.-]`; header values re-checked before sending |
| Secrets in logs and audit | API key never logged; password/secret/token fields redacted in audit rows; credential-like query parameters (`ticket`, `token`, …) redacted before logging |
| Failure injection abused | Internal path blocked at the proxy; disabled in production unless enabled; shared token LB → backend; `?delay=` override only while enabled |
| Retry storms amplifying an outage | Retry budget per LB instance (20 % of its requests + floor) and jittered backoff |
| Unsafe production deployment | Startup refuses with named problems: missing key/secret/database, short key, simulation without a token |

---

## 7. Dashboard data flow

```text
LiveStreamProvider (one per tab)
  EventSource /api/dashboard/stream ──► topics: overview, servers, metrics, requests,
                                         events, cluster, rate_limit, load_test
  on error: GET /api/auth/me → 401 → /login (no retry loop)
            else reconnect with backoff 2 s → 10 s
  3 failures in a row: poll /api/dashboard/snapshot every 5 s until the stream reopens
Pages read topics via useLiveTopic(); actions call the REST API and refresh once.
History views (Health transitions, stored requests, stored traffic, Activity) query
Postgres-backed endpoints on demand.
```

---

## 8. Deployment topology (Docker Compose)

```text
postgres (healthy) ─┐
redis (healthy) ────┼─► backend-migrate (completed) ─► backend-1/2/3 (healthy)
                    │                                        │
                    └────────────────────────────────────────┴─► load-balancer (+ lb-2, profile ha)
                                                                   healthy = GET :9100/api/dashboard/health
                                                                        │
                                                                        └─► frontend (healthy)
Published: 3000, 9000 (9001), 5433, 6380 on all interfaces; 9100 (9101) on 127.0.0.1.
Restart policy unless-stopped; stop_grace_period 15 s (LB) / 10 s (backends).
```
