# Operations guide: start, demo, load testing, algorithms, troubleshooting

## 1. Start the system

```bash
cp -n .env.example .env  # only creates .env if it doesn't exist (never overwrite an existing .env)
#   PowerShell: if (-not (Test-Path .env)) { Copy-Item .env.example .env }
# Set every secret in .env: ADMIN_API_KEY (16+ chars), SESSION_SECRET, DASHBOARD_ADMIN_PASSWORD (10+),
# SIMULATION_TOKEN, JWT_SECRET, WEBHOOK_SECRET, POSTGRES_PASSWORD. For example:
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"

docker compose up -d --build                 # one load balancer
docker compose --profile ha up -d --build    # two load-balancer replicas (adds :9001 / :9101)
docker compose ps                            # wait until everything is "healthy" (about 1 minute)
npm run docker:smoke                         # 15 end-to-end checks against the running stack
```

| URL | What |
|---|---|
| http://localhost:3000 | Dashboard: sign in as `admin` with `DASHBOARD_ADMIN_PASSWORD` |
| http://localhost:9000 | Load balancer (API traffic) · `/docs` Swagger UI |
| http://127.0.0.1:9100/api/dashboard | Management API (credentials required) |

Stop with `docker compose --profile ha stop`. Data survives in the `pgdata` volume. `docker compose down -v` deletes all data; don't use it unless you mean to.

## 2. Demo flow (about 10 minutes)

1. **Sign in.** Open http://localhost:3000/servers. You are redirected to `/login?next=/servers`. Sign in and you return to Servers, and the header shows your name and role.
2. **Traffic rotates.** Overview → *Send test request* a few times, or `for i in 1 2 3 4 5 6; do curl -s -o /dev/null -D - localhost:9000/api/test | grep -i x-served-by; done`.
3. **Algorithms.** Algorithms → switch to *Weighted Round Robin*; on Servers, set server-1's weight to 3. Send traffic again: server-1 receives about three times as much. Switch back afterwards.
4. **Load test.** Load Testing → 5,000 requests, concurrency 50, `/api/test`. Watch live progress, then p50/p95/p99 and the per-backend distribution.
5. **Failure simulation.**
   - Failure Simulation → server-2 → failure rate 30 %, status 503 → Apply. Run another load test: nearly every request still succeeds, because 503s on GET are retried on another backend (`x-retry-count`).
   - Set the failure rate to 100 % with status 500: 500s are not retried, so after 5 failures in a row the circuit breaker opens for server-2 (Servers page) and traffic shifts away. With a low rate the breaker opens only by chance (5 consecutive failures). Health checks keep passing in this mode.
   - *Fail all* or *Take down* (confirm): the load balancer probes server-2 at once, so Health shows it unhealthy with the reason within a second. *Recover*: back in rotation at once. A real outage, for example `docker compose stop backend-2`, is detected after 3 failed probes (about 9 s); after a restart, recovery takes 2 successful probes (about 6 s).
6. **Health history.** Health → transition log with reasons (`ECONNREFUSED`, `HTTP 503`, ...), stored in Postgres for every replica.
7. **Routing.** Routing → the `/api/products` rule sends traffic to the "products" group. Add a canary (10 % to "special") and observe `x-canary` across 20 requests.
8. **History.** Analytics → *Stored traffic history* (1 h / 6 h / 24 h / 7 d). Requests Log → *Stored history*, filter `5xx`.
9. **Audit and accounts.** Activity shows every change above with your username. Security → create a `viewer` account, sign in as it in a private window: everything is visible, every change is refused (403) and the banner says read-only.
10. **Replicas.** With `--profile ha`: change the algorithm on lb-1 and query `http://127.0.0.1:9101/api/dashboard/algorithm` with the key. lb-2 has it too.

## 3. Load testing guide

- **Built-in engine** (dashboard or `POST /load-tests`) targets only the load balancer's own proxy port: no external targets, at most 100,000 requests, concurrency 500 and 300 s. Load-test traffic bypasses the rate limiter (per-process token) and is excluded from the stored request log, but counted in the rollups (`load_test_requests`).
- **Suite:** `npm run test:load-suite 2000 50` runs all 8 algorithms, then the two failure scenarios, and prints a table. It restores the algorithm and simulations even on error.
- **External tools** (k6, autocannon, wrk) can target `http://localhost:9000/...`. Raise or disable the rate limit first (Traffic Control, or `PUT /rate-limit {"enabled":false}`), or every client IP is limited to burst 200 at 100 req/s.
- **Reading results:**
  - p50 is typical latency; p95 and p99 show queuing.
  - With one client IP, `ip-hash` and `consistent-hashing` put all traffic on one server. That is correct: they hash the client.
  - Throughput on a laptop is bound by Docker networking and the shared CPU. Compare runs on the same machine only.
- **Retries under failure:** check `retry_budget` in `/overview` (`window_retries`, `denied_total`). The budget is per load-balancer instance. Denials mean it stopped a retry storm.
- **The 500 failure run varies:** the breaker opens only after 5 failures in a row. With a random 30 % that happens by chance, so one run may shed server-2 early (few failures) and another late (more failures). The 503 run is stable because every 503 on GET is retried.

## 4. Algorithms

| Id | How it picks | Use when |
|---|---|---|
| `round-robin` | Next server in order | Uniform servers and requests |
| `weighted-round-robin` | Smooth weighted (nginx style): weights 3:1:1 give A B A C A, not A A A B C | Servers of different sizes |
| `random` | Uniform random | Simple, stateless, many LB replicas |
| `weighted-random` | Random proportional to weight | Weighted, without shared state |
| `least-connections` | Fewest in-flight requests (ties: round robin) | Requests of varying duration |
| `weighted-least-connections` | Lowest in-flight / weight | Varying duration and sizes |
| `ip-hash` | Hash of the client IP | Simple affinity without cookies |
| `consistent-hashing` | Hash ring with virtual nodes, keyed by client IP | Affinity that moves only ~1/n of clients when servers change |

All of them choose only among eligible servers (healthy, enabled, not draining, breaker closed or half-open with a free probe). Switching is instant and persisted. Sticky-session cookies (per routing rule) take precedence over the algorithm.

## 5. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Load balancer exits at start: `[Config] Refusing to start in production:` followed by the problems | A required setting is missing or unsafe (`ADMIN_API_KEY` < 16, `SESSION_SECRET`, `LB_DATABASE_URL`, `SIMULATION_TOKEN`). Set it in `.env`, then `docker compose up -d`. |
| `docker compose up` fails: `SESSION_SECRET must be set (see .env.example)` (or another variable) | Compose requires that variable. Copy it from `.env.example` and set a value. |
| `load-balancer` stays unhealthy | `docker compose logs load-balancer`. Usually Postgres isn't reachable yet; the container restarts until it is. |
| Sign-in: "Invalid username or password" | The first admin is created only when no account exists. Changing `DASHBOARD_ADMIN_PASSWORD` later has no effect. Change the password on the Security page, or have another admin reset it. |
| Sign-in: "Too many failed sign-ins" | Lockout per user and client for `LOGIN_LOCKOUT_SECONDS` (15 min). Wait, or restart the load balancer (counters are in memory). |
| Dashboard keeps returning to `/login` | The session expired (8 h), the password or role changed, or `SESSION_SECRET` changed. Sign in again. |
| Header shows **Polling** | The live stream failed three times; the dashboard polls every 5 s and switches back automatically. Check `docker compose logs frontend load-balancer`. |
| `curl localhost:9000/api/dashboard/...` → 404 | Intended: the management API is on `127.0.0.1:9100`. |
| `401 Authentication required` from `:9100` | Send `x-api-key: $ADMIN_API_KEY` or `Authorization: Bearer <token>`. Reads need credentials too. |
| `403` on a change | You are signed in as a viewer. |
| Failure Simulation says it is disabled / `SIMULATION_DISABLED` | `SIMULATION_ENABLED=false` (the default in production). Set it to `true`, with the same `SIMULATION_TOKEN` for the LB and the backends. |
| `backend_synced: false` after a simulation change | The backend rejected the token or was unreachable; `backend_error` says why. Check that `SIMULATION_TOKEN` is identical for both. |
| `503 PERSISTENCE_UNAVAILABLE` on a change | Postgres is unreachable; nothing was changed. Start it: `docker compose start postgres`. |
| Stored history panels say unavailable | No database (in-memory mode) or Postgres down. `GET /system` → `history`. |
| A backend I deleted from `BACKEND_SERVERS` is still listed | The stored configuration wins after the first boot; remove it on the Servers page. |
| `npm run test:integration` refuses to start | Ports 8001–8003 or 9000 are busy: `docker compose --profile ha stop load-balancer load-balancer-2 frontend`, then start them again afterwards. |
| Backend tests fail on `prisma migrate deploy` | Postgres and Redis must run: `docker compose start postgres redis`. |
| Many 429s during load tests with external tools | The rate limit applies per client IP. Raise or disable it on Traffic Control. |
