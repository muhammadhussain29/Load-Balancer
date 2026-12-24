# Final test results

All results below come from runs on 2026-12-24, on the development machine (Windows 11, Node 22.14, Docker Desktop). The runs used the local Compose stack (`--profile ha`: 2 load balancers, 3 backends, Postgres 17, Redis 7). Every number is copied from command output; nothing is estimated. No test was disabled, skipped or weakened to get a green result.

## Summary

| Suite | Command | Result |
|---|---|---|
| LB unit: routing & affinity | `npm run test:routing` | ✅ 14/14 |
| LB unit: reliability | `npm run test:reliability` | ✅ 13/13 |
| LB unit: strategies | `npm run test:unit` | ✅ 12/12 |
| LB unit: load-test engine | `npm run test:load` | ✅ 9/9 |
| LB unit: rate limit & event bus (real Redis) | `npm run test:ratelimit` | ✅ 8/8 |
| LB unit: proxy streaming | `npm run test:proxy` | ✅ 16/16 |
| LB unit: control plane (real Postgres) | `npm run test:control-plane` | ✅ 12/12 |
| LB unit: security & history (real Postgres) | `npm run test:security` | ✅ 19/19 |
| **LB unit total** | `npm run test:unit-all` | ✅ **103/103**, exit 0 |
| End-to-end integration | `npm run test:integration` | ✅ **21/21** |
| Shop API (Vitest + Supertest, real Postgres/Redis) | `npm run test:backend` | ✅ **71/71** (10 files) |
| Frontend (Vitest + Testing Library) | `cd frontend && npm test` | ✅ **17/17** (4 files) |
| Frontend types | `cd frontend && npx tsc --noEmit` | ✅ no errors |
| Frontend lint | `cd frontend && npx eslint` | ✅ no errors, no warnings |
| Frontend production build | `cd frontend && npx next build` | ✅ 21 routes plus Proxy (Middleware) |
| Backend types | `cd backend-server && npx tsc --noEmit` | ✅ no errors |
| Compose smoke test (rebuilt images) | `npm run docker:smoke` | ✅ **15/15** |
| Load suite (all algorithms + failures) | `npm run test:load-suite 2000 50` | ✅ see below |
| Manual browser walkthrough | Chrome, http://localhost:3000 | ✅ see below |

The full LB unit suite was rerun on the final code (103/103, exit 0) after the last code changes: the separate socket pool for event streams, the exclusive backoff bound, and ordered health-history writes. The integration suite was rerun after them, and the smoke test against images rebuilt from them.

## Issues found by the tests and fixed (not hidden)

1. **Intermittent failure in the security suite, retry backoff.** `retryDelayMs` used `Math.round`, so the jittered delay could reach the documented exclusive upper bound (`base × attempt × 1.5`). It now uses `Math.floor`, and deterministic edge-case assertions were added.
2. **Intermittent failure in the security suite, health history.** Two health transitions recorded in the same instant were flushed concurrently on different pool connections, so they could commit with ids out of order, and a read could miss a flush still in flight. Flushes are now chained, and shutdown flushes pending health events. The suite then passed 5 runs in a row, plus the full suite rerun.

## Load testing

### Single run (built-in engine through the management API, rebuilt images)

`POST /load-tests {"totalRequests":10000,"concurrency":50,"targetPath":"/api/test"}`, algorithm `least-connections` (the stored setting):

| Metric | Value |
|---|---|
| Completed / successful / failed | 10,000 / 10,000 / 0 |
| Status codes | 200 × 10,000 |
| Throughput | 375.84 req/s (26.6 s) |
| Latency avg / min / max | 132.76 / 19.02 / 832.35 ms |
| p50 / p95 / p99 | 119 / 260 / 367 ms |
| Distribution | server-1 3,348 · server-2 3,325 · server-3 3,327 |

An earlier run on the same stack before the image rebuild measured 470.04 req/s, p50 92 ms, p95 195 ms, p99 298 ms, and 3,332 / 3,313 / 3,355. Throughput on this laptop varies with Docker and CPU load. Compare runs on the same machine only.

After that earlier run the database held 10,024 requests in `metrics_minute` (10,000 of them flagged as load test) but only 24 rows in `request_log`. Load-test traffic is excluded from per-request rows by design and counted in the rollups.

### Load suite: 2,000 requests × concurrency 50 per run

| Run | OK | req/s | p50 | p95 | p99 | Distribution |
|---|---|---|---|---|---|---|
| round-robin | 2000/2000 | 292.78 | 140 | 279 | 888 | 668 / 666 / 666 |
| weighted-round-robin | 2000/2000 | 341.41 | 128 | 209 | 742 | 667 / 667 / 666 |
| random | 2000/2000 | 383.73 | 104 | 272 | 516 | 657 / 637 / 706 |
| weighted-random | 2000/2000 | 432.43 | 105 | 162 | 458 | 643 / 705 / 652 |
| least-connections | 2000/2000 | 422.39 | 99 | 252 | 455 | 672 / 668 / 660 |
| weighted-least-connections | 2000/2000 | 478.13 | 95 | 152 | 341 | 674 / 670 / 656 |
| ip-hash | 2000/2000 | 438.40 | 89 | 221 | 488 | all on server-3 (one client IP: expected) |
| consistent-hashing | 2000/2000 | 410.34 | 103 | 242 | 355 | all on server-1 (one client IP: expected) |
| server-2 fails 30 % with **500** (run A) | 1880/2000 | 490.32 | 90 | 173 | 304 | 817 / 367 / 816 |
| server-2 fails 30 % with **500** (run B) | 1992/2000 | 362.25 | 114 | 274 | 470 | 993 / **15** / 992 |
| server-2 fails 30 % with **503** | **2000/2000** | 333.22 | 141 | 254 | 347 | 944 / 102 / 954 |

Distribution is server-1 / server-2 / server-3; latencies are in ms. All weights are equal, so the weighted strategies behave like their unweighted versions.

- **500 runs:** 500 is not retried, because it is not known to be safe, and no retries were recorded. The circuit breaker opens only after 5 failures *in a row*; at a random 30 % that happens by chance, so the outcome varies.
  - **Run A** comes from a first execution of the suite, which had only the 500 scenario. server-2 kept receiving traffic between breaker openings (367 requests), and 120 requests failed.
  - **Run B** comes from the final execution. The breaker opened almost immediately and server-2 received only 15 requests; 8 failed.
  - Both runs are reported. The algorithm rows above are from the final execution. The first execution's algorithm rows were also all 2000/2000, at 440–595 req/s.
- **503 run:** 503 on GET is retried on another backend. All 2,000 succeeded. The retry budget recorded 46 retries in its window and 0 denials.
- **After the suite:** it restored the algorithm (`least-connections`) and the simulation. The breaker it left open on server-2 was reset through the API. Both replicas then reported all breakers CLOSED.

The retry-storm protection is also tested deterministically in the security suite: 200 requests against a cluster where every backend fails stay under 1.1× + floor backend hits, not 3×.

## Compose smoke test (15 checks, rebuilt images)

PASS: management API responds on the admin port · needs credentials · public port does not expose it · BFF requires a session · sign-in sets an HttpOnly cookie · BFF proxies with the session · cross-site mutation rejected · traffic reaches all 3 backends · stopped backend marked unhealthy · no traffic to the stopped backend · restarted backend recovers · failure simulation accepted by the backend · simulated failure takes it out of rotation · recovery returns it · proxied requests stored in Postgres.

Cross-replica check: one session token from lb-1 was accepted by lb-1 (`:9100`) and lb-2 (`:9101`), both 200.

## Browser walkthrough (Chrome, localhost:3000)

Done on the final frontend build. The LB changes made afterwards don't touch the UI or the API contract.

- Unauthenticated `/servers` → `/login?next=/servers`; sign-in returns to Servers, and the header shows admin / ADMIN.
- Health page: real probe latency and failure reasons (`ECONNREFUSED`, `HTTP 500`), plus the stored transition log.
- Failure Simulation: *Take down* (confirm dialog) → server-2 down and unhealthy; *Recover* → healthy.
- Security, System, Analytics (stored-history card) and Requests (stored log) render with real data.
- No console errors. Sign-out → login page.

## Secret exposure check

Each `.env` value of 8 or more characters (7 values) was searched for, reporting key names only, in:
- every tracked file
- the full git history (all commits, patches)
- `docker compose logs` of the running stack.

Result: **none found** in any of them.

## Not run / limitations of this verification

- **Backend ESLint:** `backend-server` has no ESLint configuration (`npx eslint` downloads a tool and exits 2 without a config). This is not a regression. TypeScript (`tsc --noEmit`) is that package's static check and is clean.
- **Integration suite and running stack:** the suite needs ports 8001–8003 and 9000 free, so the compose load balancers and frontend were stopped for it and restarted (healthy) afterwards.
- **Hosting:** not deployed anywhere, by your decision. No production deployment is claimed as verified.
- **Not tested:** HTTP/2 and TLS (not implemented); multi-host network partitions; long soak tests (hours).
- **Pre-existing user data:** the stored configuration contains a fourth server (`server-4`, `localhost:8000`, unhealthy inside Docker) and the algorithm `least-connections`. Both were set through the dashboard on 2026-12-19 and were left untouched. They are why least-connections is the "stored setting" above, and why server-4 appears unhealthy on the Health page.
