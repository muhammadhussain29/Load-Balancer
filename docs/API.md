# Management API reference

Base URL: `http://127.0.0.1:9100/api/dashboard` in Docker Compose (the `ADMIN_PORT` listener). Without `ADMIN_PORT` it is `http://localhost:9000/api/dashboard`. The public proxy port never serves these routes when `ADMIN_PORT` is set (404).

## Conventions

- **Responses:** `{ "success": true, "message": "...", "data": ... }`, and on errors `{ "success": false, "message": "...", "data": { "code": "..." } | null }`.
- **Authentication** is required for every route except `GET /health`, `POST /auth/login` and `POST /auth/password` (which checks its own credentials):
  - `x-api-key: <ADMIN_API_KEY>` (also `Authorization: ApiKey <key>`): automation, admin rights. Optional `x-admin-actor: <name>` is recorded in the audit log as `api-key:<name>`.
  - `Authorization: Bearer <session token>` from `POST /auth/login`: the user's role applies.
- **Status codes:**
  - `401`: missing or invalid credentials, or an expired or revoked session.
  - `403`: the viewer role tried a change, or simulation is disabled.
  - `400`: validation error.
  - `404`: unknown entity.
  - `409`: conflict.
  - `429`: sign-in lockout.
  - `503`: the change could not be persisted (`PERSISTENCE_UNAVAILABLE`; nothing was changed) or history is unavailable.
- **Audit:** every request that changes something, and every rejected attempt (sampled), is written to the audit log.

```bash
K="x-api-key: $ADMIN_API_KEY"; A=http://127.0.0.1:9100/api/dashboard
```

## Health and authentication

| Method | Path | Body / query | Notes |
|---|---|---|---|
| GET | `/health` | | `{"status":"ok"}`; 503 `{"status":"draining"}` during shutdown. Unauthenticated. |
| POST | `/auth/login` | `{ "username", "password" }` | → `{ token, expires_in, user: { username, role } }`. 401 `INVALID_CREDENTIALS`; 429 `LOGIN_LOCKED` + `Retry-After`. The BFF forwards the browser IP in `x-client-ip` for the lockout. |
| GET | `/auth/me` | | `{ username, role, kind: "session"\|"api-key", actor }` |
| POST | `/auth/password` | `{ "current_password", "new_password" }` | Session only. Returns a fresh token; all older tokens of the user are revoked. 403 on a wrong current password. |
| GET | `/users` | | Admin. `{ users: [{ username, role, created_at, updated_at, last_login_at }], persistent }` |
| POST | `/users` | `{ "username", "password", "role": "admin"\|"viewer" }` | Admin. Username: 3–40 chars of `a-z 0-9 . _ -`. Password: 10–200 chars. 409 `USER_EXISTS`. |
| PUT | `/users/:username` | `{ "role"?, "password"? }` | Admin. Revokes the user's sessions. 409 `LAST_ADMIN` when demoting the last admin. |
| DELETE | `/users/:username` | | Admin. 404 `USER_NOT_FOUND`; 409 `LAST_ADMIN` / `SELF_DELETE`. |

```bash
TOKEN=$(curl -s $A/auth/login -H 'content-type: application/json' \
  -d '{"username":"admin","password":"<DASHBOARD_ADMIN_PASSWORD>"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).data.token')
curl -s $A/auth/me -H "authorization: Bearer $TOKEN"
```

## Live telemetry (this instance)

| Method | Path | Query | Notes |
|---|---|---|---|
| GET | `/overview` | | Totals, active servers, algorithm, retries and retry budget, streams, Redis, persistence |
| GET | `/servers` | | Per server: health (`health.last_probe`, `last_failure`, streaks), breaker, weight, active requests, simulation, counters, average latency |
| GET | `/metrics` | | Percentiles, distribution, per-server stats, time series |
| GET | `/requests` | `page`, `limit` (≤100), `method`, `status`, `serverId`, `search` | In-memory window (`REQUEST_HISTORY_LIMIT`) |
| GET | `/stream` | | Server-Sent Events: `overview`, `servers`, `metrics`, `requests`, `events`, `cluster`, `rate_limit`, `load_test`. Full snapshot on connect, then only changed topics; 15 s heartbeat. |
| GET | `/snapshot` | | The same topics in one JSON response (polling fallback) |
| GET | `/events` | `limit`, `type` (prefix) | Cluster event feed (all replicas through Redis) |
| GET | `/cluster` | | Instance, Redis, shared state, limiter backend, persistence, uptime |
| GET | `/system` | | Effective configuration; secrets shown only as `configured` or `ephemeral`; persistence and history status |

## Stored history (Postgres, all replicas)

| Method | Path | Query | Notes |
|---|---|---|---|
| GET | `/request-log` | `limit` (1–100, default 50), `before` (cursor id), `status` (`2xx`…`5xx`, `error`, or a code), `method`, `serverId`, `search` (path substring), `from`, `to` (ISO) | `{ items, next_cursor, source }`. Without a database it returns the in-memory window (`source: "memory"`). Load-test traffic is not included. |
| GET | `/metrics/history` | `minutes` (5–10080, default 60) | `{ bucket: "1 minute"\|"1 hour", points: [{ at, requests, errors, load_test_requests, avg_latency_ms, max_latency_ms }], by_server }`. 503 `HISTORY_UNAVAILABLE` without a database. |
| GET | `/health-history` | `serverId`, `limit` (1–500) | `{ items: [{ at, instance, server_id, healthy, reason, latency_ms }], source }` |
| GET | `/audit` | `limit`, `before`, `outcome` (`success`\|`failed`\|`denied`), `entity` (`server`\|`group`\|`rule`\|`setting`) | Newest first with a cursor |
| GET | `/load-tests` | | Finished and running tests (stored and local) |

## Servers

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/servers` | `{ "server_id", "host", "port", "name"?, "weight"? (1–100), "enabled"? }` | SSRF-validated host (allowlist `ALLOWED_BACKEND_HOSTS`; metadata, link-local and prohibited ranges refused). 201; 409 duplicate id or host:port. |
| PUT | `/servers/:id` | `{ "name"?, "host"?, "port"?, "weight"?, "enabled"? }` | |
| DELETE | `/servers/:id` | `?drainFirst=true` | Drain first, removed once idle |
| POST | `/servers/:id/enable` · `/disable` · `/drain` · `/undrain` · `/circuit-breaker/reset` | | Runtime state, audited |
| GET | `/servers/:id/simulation` | | `{ simulation_enabled, simulation: { delay, failed, failure_status, failure_rate, down, state } }` |
| POST | `/servers/:id/simulation` | `{ "delay"? (0–30000 ms), "failure_rate"? (0–100 %), "failed"?, "failure_status"? (400–599), "down"?, "state"? ("normal"\|"failed"\|"down") }` | `state: "normal"` recovers everything. Response has `backend_synced` (and `backend_error`). 403 `SIMULATION_DISABLED`. |

```bash
curl -s -X POST $A/servers/server-2/simulation -H "$K" -H 'content-type: application/json' -d '{"failure_rate":30,"delay":200}'
curl -s -X POST $A/servers/server-2/simulation -H "$K" -H 'content-type: application/json' -d '{"state":"normal"}'
```

## Algorithm and traffic policy

| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/algorithm` | | Active strategy and catalogue |
| PUT / POST | `/algorithm` | `{ "algorithm" }` | `round-robin`, `weighted-round-robin`, `random`, `weighted-random`, `least-connections`, `weighted-least-connections`, `ip-hash`, `consistent-hashing`. Persisted. |
| GET | `/rate-limit` | | Policy and limiter statistics |
| PUT | `/rate-limit` | `{ "enabled"?, "capacity"?, "refillPerSecond"? }` | Applied cluster-wide via Redis |

## Routing

| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/routes`, `/routes/:id` | | Rules by priority |
| POST | `/routes` | `{ "id"? ([A-Za-z0-9_.-], ≤64), "name" (≤100 printable), "priority" (1–10000), "type": "path"\|"header"\|"host", "match": { "path"?, "matchType"?: "exact"\|"prefix"\|"regex", "header"?, "value"?, "host"? }, "targetGroup", "enabled"?, "affinity"?: { "enabled", "cookieName"?, "ttlSeconds"? }, "canary"?: { "enabled", "targetGroup", "weight" (0–100) } }` | Precedence: header rules → path rules → host rules, then priority (lower first). The first match wins; no match → `default` group. |
| PUT | `/routes/:id` | partial rule | Keeps the canary unless one is given (`null` removes it) |
| DELETE | `/routes/:id` | | |
| POST | `/routes/reorder` | `{ "ruleIds": [...] }` | Reassigns priorities |
| GET / POST | `/backend-groups` | `{ "name" ([a-z0-9_-]), "serverIds": [...] or ["*"], "description"?, "fallbackGroup"? }` | `missingServerIds` reported on GET |
| PUT / DELETE | `/backend-groups/:name` | | A group used by a rule or canary cannot be deleted |

## Load testing

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/load-tests` | `{ "totalRequests" (≤ `LOAD_TEST_MAX_REQUESTS`, 100,000), "concurrency" (≤500), "targetPath" ("/…", not "/_*"), "method"?, "headers"?, "body"?, "durationSeconds"? (≤300), "timeoutMs"? }` | Always targets this load balancer's own proxy port: no external targets. One test at a time (409). 201 `{ testId, ... }`. |
| GET | `/load-tests/active`, `/load-tests/:id` | | `{ testId, status, stopReason, config, progress: { completedRequests, percentComplete, elapsedTimeMs, ... }, metrics: { totalRequests, successfulRequests, failedRequests, requestsPerSecond, averageLatencyMs, minLatencyMs, maxLatencyMs, p50LatencyMs, p95LatencyMs, p99LatencyMs, timeoutCount, statusDistribution, backendDistribution, errorBreakdown }, recentSamples }` |
| POST | `/load-tests/:id/stop` | | Stops a running test |
