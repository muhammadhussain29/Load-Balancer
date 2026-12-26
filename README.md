# Nexus: Layer 7 Load Balancer

![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)

An HTTP load balancer written from scratch in Node.js, without any proxy library. It distributes traffic across three replicas of a TypeScript e-commerce API, and a Next.js dashboard lets you watch and control that traffic live. One command starts the whole system in Docker.

## Contents

- [Features](#features)
- [Architecture](#architecture)
- [Quick start](#quick-start)
- [Try it](#try-it)
- [Configuration](#configuration)
- [Testing](#testing)
- [Local development](#local-development)
- [Project structure](#project-structure)
- [Documentation](#documentation)
- [Known limitations](#known-limitations)

## Features

**Load balancing and routing**
- Eight algorithms, switchable at runtime: round robin, random and least connections (each also weighted), IP hash, and consistent hashing
- Routing by path, header or host, with backend groups, canary releases and signed sticky sessions
- Streaming proxy for HTTP/1.1, WebSocket and Server-Sent Events

**Resilience**
- Active health checks, a circuit breaker per backend, connection draining and graceful shutdown
- Safe retries on another backend, with jittered backoff and a retry budget that prevents retry storms
- Rate limiting per client, shared between replicas through Redis, with an in-memory fallback

**Control and security**
- Configuration, audit log and traffic history stored in Postgres, so they survive restarts and stay in sync between replicas
- Management API on a separate port, with admin and read-only accounts
- Protection against SSRF and DNS rebinding, sign-in lockout, and HttpOnly session cookies

**Dashboard**
- Live metrics, server control, a routing editor, load testing (p50/p95/p99), failure simulation, request logs and the audit trail

**Shop API behind the load balancer**
- JWT authentication, products, reviews, transactional orders, GraphQL, signed webhooks, background jobs and OpenAPI docs

## Architecture

```mermaid
flowchart TD
    client["API clients"] -->|":9000"| lb
    browser["Browser"] -->|":3000"| ui["Dashboard<br/>Next.js"]
    ui -->|"management API :9100"| lb["Load balancer<br/>Node.js"]
    lb --> b1["backend-1"]
    lb --> b2["backend-2"]
    lb --> b3["backend-3"]
    b1 & b2 & b3 --> pg[("Postgres<br/>shop data, LB config, history")]
    b1 & b2 & b3 --> redis[("Redis<br/>cache, rate limits, events, jobs")]
    lb --> pg
    lb --> redis
```

For each request, the load balancer:

1. blocks internal paths and checks the client's rate limit;
2. matches the routing rules to pick a backend group;
3. uses the active algorithm to pick a healthy server from that group;
4. streams the request, retrying on another server when that is safe;
5. streams the response back and records metrics.

[ARCHITECTURE.md](ARCHITECTURE.md) has the detailed diagrams.

## Quick start

You need Docker with Compose v2.

**1. Clone the repository and create your `.env` file**

```bash
git clone https://github.com/muhammadhussain29/Load-Balancer.git
cd Load-Balancer
cp -n .env.example .env
```

In PowerShell, replace the last line with `if (-not (Test-Path .env)) { Copy-Item .env.example .env }`.

**2. Replace every `change-me` value in `.env`.** This command generates a suitable value:

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

**3. Start everything**

```bash
docker compose up -d --build
docker compose ps    # wait until the services are healthy
```

**4. Open http://localhost:3000** and sign in as `admin` with your `DASHBOARD_ADMIN_PASSWORD`.

| Address | Service |
|---|---|
| http://localhost:3000 | Dashboard |
| http://localhost:9000 | Load balancer (public entry point for the API) |
| http://localhost:9000/docs | Swagger UI for the Shop API |
| http://127.0.0.1:9100/api/dashboard | Management API (this machine only, credentials required) |

To run a second load balancer replica on port 9001, use `docker compose --profile ha up -d --build`. Stop the system with `docker compose down`; your data is kept.

### Demo accounts

The Shop API is seeded with `admin@nexus.dev` and `customer1@nexus.dev` to `customer24@nexus.dev`. Set their passwords with `SEED_ADMIN_PASSWORD` and `SEED_CUSTOMER_PASSWORD` in `.env` before the first start. If you leave them empty, random passwords are generated and printed once:

```bash
docker compose logs backend-migrate
```

## Try it

```bash
# Requests rotate across the backends
for i in 1 2 3 4; do curl -si localhost:9000/api/system/info | grep -i x-served-by; done

# Header routing: v2 requests go to server-3
curl -si -H "x-version: v2" "localhost:9000/api/products?limit=2"

# Canary release: about 10% of requests show x-canary: true
for i in $(seq 1 20); do curl -s -o /dev/null -D - localhost:9000/api/categories | grep -i x-canary; done

# Live stream through the load balancer (Ctrl+C to stop)
curl -N localhost:9000/api/ticker/stream

# Sign in to the Shop API
curl -s -H "Content-Type: application/json" \
  -d '{"email":"customer1@nexus.dev","password":"<SEED_CUSTOMER_PASSWORD>"}' localhost:9000/api/auth/login
```

To see failover, run `docker compose stop backend-2` and keep sending requests. Traffic moves to the other backends, and returns after `docker compose start backend-2`. The [operations guide](docs/OPERATIONS_GUIDE.md) has a full 10-minute demo.

## Configuration

Settings live in `.env`, which is never committed. These are required:

| Variable | Purpose |
|---|---|
| `ADMIN_API_KEY` | Management API key for scripts (16+ characters) |
| `SESSION_SECRET` | Signs dashboard sessions |
| `DASHBOARD_ADMIN_PASSWORD` | Password of the first dashboard administrator (10+ characters) |
| `SIMULATION_TOKEN` | Authenticates failure simulation between the load balancer and backends (16+ characters) |
| `JWT_SECRET` | Signs Shop API access tokens |
| `WEBHOOK_SECRET` | Signs payment webhooks |
| `POSTGRES_PASSWORD` | Database password, applied when the database is first created |

Ports, rate limits, timeouts, retries and retention are optional: see the [configuration reference](docs/REFERENCE.md#4-configuration).

## Testing

| Suite | Tests | Command |
|---|---|---|
| Load balancer unit tests | 103 | `npm run test:unit-all` |
| End-to-end integration | 21 | `npm run test:integration` |
| Shop API | 71 | `npm run test:backend` |
| Frontend | 17 | `cd frontend && npm test` |
| Smoke test on the running stack | 15 checks | `npm run docker:smoke` |

Install dependencies with `npm ci` in `backend-server`, `load-balancer` and `frontend` first. The Shop API tests need Postgres and Redis, and the integration tests need ports 8001 to 8003 and 9000 free. The [testing reference](docs/REFERENCE.md#5-testing) covers setup and what each suite checks.

## Local development

Start only the database and cache in Docker:

```bash
docker compose up -d postgres redis
```

Copy `backend-server/.env.example` to `backend-server/.env` and put your `POSTGRES_PASSWORD` in its `DATABASE_URL`. Then run each part in its own terminal:

```bash
# Backend (use start:2 and start:3 for more replicas)
cd backend-server && npm ci && npm run build && npm run db:migrate && npm run db:seed && npm run start:1

# Load balancer
cd load-balancer && npm ci
ADMIN_API_KEY=<16+ characters> DASHBOARD_ADMIN_PASSWORD=<10+ characters> npm start

# Dashboard
cd frontend && npm ci && npm run dev
```

In PowerShell, set variables with `$env:NAME="value"` before `npm start`. Run this way, the load balancer keeps its configuration in memory; set `LB_DATABASE_URL` and `REDIS_URL` to persist and share it.

## Project structure

```text
load-balancer/     Proxy, algorithms, routing, resilience and management API (Node.js)
backend-server/    Shop API (TypeScript, Express, Prisma)
frontend/          Dashboard (Next.js, React, Tailwind CSS)
tests/             Load balancer unit, integration and load tests
scripts/           Smoke test and webhook sender
infra/             Postgres initialisation
docs/              Guides and references
docker-compose.yml Full stack
```

## Documentation

| Document | Contents |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Components, diagrams and request lifecycle |
| [docs/REFERENCE.md](docs/REFERENCE.md) | How each feature works, all settings, test coverage |
| [docs/API.md](docs/API.md) | Management API |
| [docs/OPERATIONS_GUIDE.md](docs/OPERATIONS_GUIDE.md) | Demo, load testing and troubleshooting |
| [docs/FINAL_IMPLEMENTATION_REPORT.md](docs/FINAL_IMPLEMENTATION_REPORT.md) | What was built and why |
| [docs/FINAL_TEST_RESULTS.md](docs/FINAL_TEST_RESULTS.md) | Measured test and load results |

## Known limitations

- The load balancer has no HTTP/2 or TLS termination. Put TLS in front of it and set `COOKIE_SECURE=true`.
- Live metrics, circuit breakers and sign-in lockouts belong to each load balancer replica. Stored history covers all replicas.
- The project has been verified locally with Docker Compose. It has not been deployed to a hosted environment.
