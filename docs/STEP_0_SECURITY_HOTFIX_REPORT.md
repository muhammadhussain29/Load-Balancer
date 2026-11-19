# Step 0 — Security Hotfix & Technical Audit Remediation Report

**Project:** Node.js Layer 7 HTTP Load Balancer & Real-Time Monitoring Dashboard  
**Phase:** Step 0 — Security Hardening & Remediation  
**Date:** November 19, 2026  
**Status:** COMPLETE & VERIFIED  

---

## 1. Executive Summary

Following the comprehensive Phase 0–8 technical audit documented in [`docs/PROJECT_AUDIT_REPORT.md`](file:///C:/00%20Muhammad%20Hussain/load-balancer/docs/PROJECT_AUDIT_REPORT.md), critical security vulnerabilities and hardening deficiencies were remediated prior to proceeding with major algorithmic features.

All remediations were implemented strictly within the existing Node.js, Express.js, and Next.js App Router architecture without external proxy dependencies, without changing project technology stacks, and with zero regression across all existing phases and test suites.

### Key Achievements:
- **Internal Proxy Route Sandboxing**: Closed route traversal and encoding bypasses targeting upstream internal management endpoints (`/_simulation` and all `/_*` prefixes) with HTTP 403 Forbidden enforcement.
- **SSRF Defense-in-Depth**: Hardened dynamic backend registration and updates (`POST` and `PUT` `/api/dashboard/servers`) using numeric IP range validation, link-local / cloud metadata blocking (AWS, GCP, Azure, Alibaba), configurable host allowlists, and DNS resolution validation without relying exclusively on regular expressions.
- **Administrative API Authentication**: Protected mutating operations (server CRUD, enable/disable, simulation controls) with an environment-based API key, timing-safe constant-time comparison, and HTTP 401 Unauthorized enforcement.
- **Secure Frontend BFF Architecture**: Designed a Next.js App Router Backend-for-Frontend (`src/app/api/[...path]/route.ts`) that proxies administrative mutations and injects server-side credentials without exposing secrets in `NEXT_PUBLIC_*` variables, URLs, or client-side JavaScript bundles.
- **HTTP Security Headers & Forwarding Cleanliness**: Mounted global security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`), bounded JSON body parser payload limits (1MB), updated CORS preflight headers to permit `x-api-key`, and stripped sensitive headers (`x-api-key`, RFC 7230 §6.1 connection tokens) from reverse proxy streams.
- **Verification Suite**: All 13 end-to-end integration tests, 4 CORS preflight verifications, TypeScript typechecking, ESLint rules, and Next.js production build pass with a 100% success rate.

---

## 2. Audit Findings & Remediations

### Finding 1: Public Exposure of Internal Simulation Endpoints (HIGH)
* **Vulnerability**: The upstream backend servers expose `/_simulation` for administrative latency injection and failure simulation. The catch-all reverse proxy route forwarded arbitrary public requests to upstream backends, allowing external clients to manipulate simulation states via `POST http://localhost:9000/_simulation`.
* **Attack Vectors Addressed**:
  - Direct URI path: `GET /_simulation`, `POST /_simulation`
  - URL percent-encoding: `/%5fsimulation`, `/%2f_simulation`
  - Multiple leading slashes: `//_simulation`, `///_simulation` (preventing WHATWG URL protocol-relative host misinterpretation)
  - Path traversal sequences: `/api/../_simulation`, `/%2e%2e/_simulation`, `/foo/..%2f_simulation`, `/\\_simulation`
  - Subpaths: `/_simulation/status`, `/_internal`
* **Remediation**:
  - Implemented [`load-balancer/src/utils/pathSecurity.js`](file:///C:/00%20Muhammad%20Hussain/load-balancer/load-balancer/src/utils/pathSecurity.js):
    1. Strips absolute URL protocol/host, query strings, and hash fragments.
    2. Collapses leading slash/backslash variations (`//` -> `/`).
    3. Decodes percent-encoding iteratively up to 5 rounds (defeating double-encoding tricks like `%252e%252e`).
    4. Normalizes backslashes to forward slashes.
    5. Resolves directory traversal using POSIX path normalization (`path.posix.normalize`).
    6. Rejects any normalized path beginning with `/_` or containing root `_` segments with HTTP 403 Forbidden and standardized envelope `{ success: false, message: "Access denied: internal path is protected", data: null }`.
  - Mounted the guard directly at entry of `handleProxyRequest` in [`load-balancer/src/proxy/proxyHandler.js`](file:///C:/00%20Muhammad%20Hussain/load-balancer/load-balancer/src/proxy/proxyHandler.js).

---

### Finding 2: Server-Side Request Forgery (SSRF) in Dynamic Server Registration (MEDIUM)
* **Vulnerability**: `POST /api/dashboard/servers` and `PUT /api/dashboard/servers/:serverId` accepted arbitrary string values for `host` without validating protocol schemes, network ranges, or internal cloud metadata addresses. An attacker could register AWS/GCP/Azure IMDS addresses (`169.254.169.254`), Alibaba metadata (`100.100.100.200`), or internal intranet hosts to coerce the load balancer's health checker and proxy into issuing requests to unauthorized internal systems.
* **Remediation**:
  - Implemented [`load-balancer/src/utils/ssrfValidator.js`](file:///C:/00%20Muhammad%20Hussain/load-balancer/load-balancer/src/utils/ssrfValidator.js):
    1. **Scheme Rejection**: Rejects any URL protocol prefix (`http://`, `https://`, `ftp://`, `file://`, `gopher://`, etc.).
    2. **Character & Delimiter Sanitization**: Rejects paths, query strings, fragments, credentials, and backslashes (`/`, `?`, `#`, `@`, `\`, `%`).
    3. **Port Isolation**: Rejects embedded port notations (e.g. `localhost:8001`) in the `host` field, mandating explicit integer validation in the dedicated `port` field.
    4. **Numeric IP Boundary Verification**: Uses `net.isIP()` and numeric octet checks rather than brittle regex patterns:
       - Prohibits Link-Local & Cloud Metadata IPv4: `169.254.0.0/16` (RFC 3927)
       - Prohibits Alibaba Cloud Metadata: `100.100.100.200`
       - Prohibits Unspecified & Broadcast: `0.0.0.0/8`, `255.255.255.255`
       - Prohibits Multicast: `224.0.0.0/4`
       - Prohibits IPv6 Link-Local & Metadata: `fe80::/10`, `fd00:ec2::254` (AWS IMDSv6), `::` (unspecified), `ff00::/8` (multicast)
    5. **Metadata Hostname Blocking**: Explicitly rejects `metadata.google.internal`, `metadata`, `instance-data`, and `metadata.azure.com`.
    6. **Configurable Host Allowlist**: Enforces `ALLOWED_BACKEND_HOSTS` (defaults to local environment: `localhost, 127.0.0.1, ::1`).
    7. **DNS Resolution Verification**: Resolves non-IP hostnames via `dns.promises.lookup()` and verifies all resolved IP records against prohibited ranges before allowing registration.
  - Applied asynchronously across both `addServer` (`POST`) and `updateServer` (`PUT`) in [`load-balancer/src/controllers/dashboardController.js`](file:///C:/00%20Muhammad%20Hussain/load-balancer/load-balancer/src/controllers/dashboardController.js).

---

### Finding 3: Missing Authentication on Dashboard Administrative APIs (LOW/MEDIUM)
* **Vulnerability**: All `/api/dashboard/*` endpoints were accessible without authentication, permitting anyone with network reachability to alter routing configurations, disable nodes, delete servers, or trigger synthetic failures.
* **Remediation**:
  - Implemented [`load-balancer/src/middleware/auth.js`](file:///C:/00%20Muhammad%20Hussain/load-balancer/load-balancer/src/middleware/auth.js):
    - Configured via environment variable `ADMIN_API_KEY`.
    - Generates an ephemeral cryptographic key with warning on startup if unset, preventing hardcoded default credentials in source code.
    - Inspects incoming requests for:
      1. `x-api-key` header
      2. `Authorization: Bearer <token>` or `Authorization: ApiKey <token>`
      3. `admin_api_key` cookie
    - Compares keys using `crypto.timingSafeEqual()` on SHA-256 hashes to eliminate timing attack vectors.
    - Returns HTTP 401 Unauthorized with `{ success: false, message: "Unauthorized: missing or invalid admin API key", data: null }` for missing or invalid credentials.
  - Attached to all mutating administrative routes in [`load-balancer/src/routes/dashboardRoutes.js`](file:///C:/00%20Muhammad%20Hussain/load-balancer/load-balancer/src/routes/dashboardRoutes.js):
    - `POST /api/dashboard/servers` (addServer)
    - `PUT /api/dashboard/servers/:serverId` (updateServer)
    - `DELETE /api/dashboard/servers/:serverId` (deleteServer)
    - `POST /api/dashboard/servers/:serverId/enable` (enableServer)
    - `POST /api/dashboard/servers/:serverId/disable` (disableServer)
    - `POST /api/dashboard/servers/:serverId/simulation` (setServerSimulation)
    - `POST /api/dashboard/algorithm` (future balancing algorithm switches)
    - `PUT /api/dashboard/algorithm` (future balancing algorithm configuration)

---

### Finding 4: Client-Side Secret Exposure & Browser Authentication Architecture
* **Requirement**: Protect administrative operations from the browser without exposing secrets in `NEXT_PUBLIC_*` environment variables, URLs, or client-side JavaScript bundles.
* **Remediation**:
  - Implemented Next.js App Router Backend-for-Frontend (BFF) Route Handler at [`frontend/src/app/api/[...path]/route.ts`](file:///C:/00%20Muhammad%20Hussain/load-balancer/frontend/src/app/api/%5B...path%5D/route.ts):
    - Next.js server acts as a trusted reverse-proxy intermediary on port 3000.
    - Reads server-side only `ADMIN_API_KEY` (without `NEXT_PUBLIC_` prefix) and `LOAD_BALANCER_URL` (`http://localhost:9000/api`).
    - Browser clients call same-origin `/api/...` endpoints (`NEXT_PUBLIC_API_BASE_URL=/api`).
    - The server-side route handler injects `x-api-key: ADMIN_API_KEY` to requests bound for port 9000.
    - Zero secrets are embedded into the client-side JavaScript bundle or visible in browser developer tools network URLs.

---

### Finding 5: Security Headers, CORS, and Sensitive Header Leakage
* **Remediation**:
  - Implemented [`load-balancer/src/middleware/securityHeaders.js`](file:///C:/00%20Muhammad%20Hussain/load-balancer/load-balancer/src/middleware/securityHeaders.js):
    - `X-Content-Type-Options: nosniff` (prevents MIME confusion attacks)
    - `X-Frame-Options: DENY` (clickjacking mitigation)
    - `X-XSS-Protection: 0` (modern standard conforming with CSP)
    - `Referrer-Policy: strict-origin-when-cross-origin`
    - `Permissions-Policy: geolocation=(), camera=(), microphone=()`
  - Updated [`load-balancer/src/middleware/cors.js`](file:///C:/00%20Muhammad%20Hussain/load-balancer/load-balancer/src/middleware/cors.js):
    - Added `x-api-key` to `Access-Control-Allow-Headers`.
    - Enforces configurable `CORS_ALLOWED_ORIGINS`.
  - Updated [`load-balancer/src/proxy/proxyHandler.js`](file:///C:/00%20Muhammad%20Hussain/load-balancer/load-balancer/src/proxy/proxyHandler.js):
    - Strips sensitive administrative header `x-api-key` before streaming to upstream backends.
    - Parses incoming `Connection` header tokens per RFC 7230 §6.1 to strip dynamic hop-by-hop headers.
  - Updated [`load-balancer/src/app.js`](file:///C:/00%20Muhammad%20Hussain/load-balancer/load-balancer/src/app.js):
    - Bound JSON and urlencoded body parsers to 1MB (`express.json({ limit: "1mb" })`) to prevent memory exhaustion DoS attacks.
    - Sanitized centralized unhandled error formatting.

---

## 3. Configuration & Environment Variables Inventory

### Load Balancer (`load-balancer/.env`)
| Variable | Default Value | Description |
|---|---|---|
| `PORT` | `9000` | HTTP listening port for Load Balancer |
| `ADMIN_API_KEY` | *(Ephemeral randomly generated)* | Secret key for administrative mutations (`POST`, `PUT`, `DELETE`) |
| `ALLOWED_BACKEND_HOSTS` | `localhost,127.0.0.1,::1` | Comma-delimited allowlist of valid backend hosts (SSRF mitigation) |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Permitted browser origins |
| `HEALTH_CHECK_INTERVAL_MS` | `5000` | Background heartbeat probe frequency |
| `HEALTH_CHECK_TIMEOUT_MS` | `2000` | Heartbeat request socket timeout |
| `PROXY_TIMEOUT_MS` | `10000` | Hard gateway timeout for streaming requests |
| `REQUEST_HISTORY_LIMIT` | `100` | In-memory capped ring buffer size for recent requests |
| `BACKEND_SERVERS` | `server-1:localhost:8001,...` | Initial bootstrap server nodes |

### Frontend (`frontend/.env.local`)
| Variable | Default Value | Exposure Scope | Purpose |
|---|---|---|---|
| `LOAD_BALANCER_URL` | `http://localhost:9000/api` | Server-Side Only | Upstream target for Next.js BFF proxy |
| `ADMIN_API_KEY` | `test-admin-key` | Server-Side Only | Injected into upstream administrative requests by Next.js server |
| `NEXT_PUBLIC_API_BASE_URL` | `/api` | Client & Server | Relative API path ensuring browser traffic routes through BFF |

---

## 4. API Security Contract Summary

| Endpoint | Method | Classification | Required Auth | SSRF / Security Rules |
|---|---|---|---|---|
| `/*` (Proxy) | ANY | Public Proxy | None | Rejects `/_*` prefix, encoded variations, and path traversal (403) |
| `/api/dashboard/overview` | GET | Telemetry | None | Public read-only system telemetry |
| `/api/dashboard/servers` | GET | Telemetry | None | Public read-only server fleet status |
| `/api/dashboard/metrics` | GET | Telemetry | None | Public read-only performance percentiles |
| `/api/dashboard/requests` | GET | Telemetry | None | Bounded pagination (`page >= 1`, `limit` 1–100) |
| `/api/dashboard/servers/:id/simulation` | GET | Telemetry | None | Read-only simulation status |
| `/api/dashboard/servers` | POST | **Administrative** | **Admin API Key** | SSRF host validation, port 1–65535, alphanumeric ID |
| `/api/dashboard/servers/:id` | PUT | **Administrative** | **Admin API Key** | SSRF host validation on update, port 1–65535 |
| `/api/dashboard/servers/:id` | DELETE | **Administrative** | **Admin API Key** | Blocked if active in-flight requests > 0 (409) |
| `/api/dashboard/servers/:id/enable` | POST | **Administrative** | **Admin API Key** | Server existence validation |
| `/api/dashboard/servers/:id/disable` | POST | **Administrative** | **Admin API Key** | Server existence validation |
| `/api/dashboard/servers/:id/simulation` | POST | **Administrative** | **Admin API Key** | Delay 0–30000ms, status 400–599 |
| `/api/dashboard/algorithm` | POST/PUT | **Administrative** | **Admin API Key** | Reserved for Phase 9 dynamic algorithm configuration |

---

## 5. Automated Verification & Test Results

### 5.1 Test Execution Summary

```text
=======================================================================
 STARTING SYSTEM HARDENING & SECURITY HOTFIX INTEGRATION TEST SUITE
=======================================================================

>> Test 1: Starting all three backend instances independently...
[✓ PASS] Test 1: Backend Startup & Direct /health Contract - 8001: healthy, 8002: healthy, 8003: healthy

>> Test 2: Starting load balancer on port 9000 & verifying CORS preflight...
[✓ PASS] Test 2: Load Balancer Startup & CORS Middleware - CORS OPTIONS: 204, x-client & x-api-key Allowed: true, Overview Status: running, Active: 3/3

>> Test 3: Verifying Round Robin request distribution (9 sequential requests)...
[✓ PASS] Test 3: Round Robin Distribution (9 requests) - Received: [server-1 -> server-2 -> server-3 -> server-1 -> server-2 -> server-3 -> server-1 -> server-2 -> server-3]

>> Test 4: Stopping server-2 and verifying exclusion...
[✓ PASS] Test 4: Unhealthy Server Exclusion - Server-2 stopped. Traffic served by: [server-3 -> server-1 -> server-3 -> server-1 -> server-3 -> server-1]

>> Test 5: Restarting server-2 and verifying automatic recovery...
[✓ PASS] Test 5: Automatic Server Recovery - Server-2 recovered. Hits: [server-1 -> server-2 -> server-3 -> server-1 -> server-2 -> server-3]

>> Test 6: Calling POST /api/dashboard/servers/server-2/disable...
[✓ PASS] Test 6: Manual Server Disable - Server-2 disabled. Traffic served by: [server-3 -> server-1 -> server-3 -> server-1 -> server-3 -> server-1]

>> Test 7: Calling POST /api/dashboard/servers/server-2/enable...
[✓ PASS] Test 7: Manual Server Enable - Server-2 re-enabled. Traffic served by: [server-1 -> server-2 -> server-3 -> server-1 -> server-2 -> server-3]

>> Test 8: Verifying Full Proxy Functionality...
[✓ PASS] Test 8: HTTP Reverse Proxy (GET/POST/PUT/DELETE, Headers, Status, Body) - GET:true, POST:true, PUT:true, DELETE:true, Status(201):true, ReqId:true

>> Test 9: Verifying Error Handling & Validation Contract...
[✓ PASS] Test 9: Error Handling & Validation (404 Not Found, 400 Bad Request, 504 Timeout, 503 No Backends) - 404:true, 400(page):true, 400(limit):true, 504:true, 503:true

>> Test 10: Verifying Dashboard APIs, Pagination Contract & Metrics Isolation...
[✓ PASS] Test 10: Dashboard APIs, Pagination Contract & Server-side Filtering - Metrics Isolation:true, Pagination:true, Servers:true, Metrics:true, Filter(POST:true, failed:true, s1:true, search:true)

>> Test 11: Testing Dynamic Server Pool Management...
[✓ PASS] Test 11: Dynamic Server Management (Add, Validate, Update, Delete) - Add(201):true, DupId(409):true, DupPort(409):true, BadPort(400):true, Update(200):true, Delete(200):true, Gone:true

>> Test 12: Testing Backend Server Behavior Simulation...
[✓ PASS] Test 12: Backend Server Behavior Simulation (Delay, Failure & Recovery) - Config(100/500/1000):true, Delays(S1:112ms, S2:508ms, S3:1014ms):true, FailDetect:true, Exclusion:true, RecoveryDetect:true, RejoinPool:true

>> Test 13: Verifying Step 0 Security Hotfixes & Audit Findings Remediation...
[✓ PASS] Test 13: Security Hotfix Verification & Vulnerability Hardening - SimBlocked(403):true, EncBlocked(403):true, TravBlocked(403):true, BadHost(400):true, MetadataSSRF(400):true, LocalhostAccepted(201):true, MissingKey(401):true, InvalidKey(401):true, AuthAccepted(200):true, PublicProxyOk(200):true

=======================================================================
 ALL 13 TESTS PASSED SUCCESSFULLY! (13/13) - SECURITY HOTFIX & SYSTEM INTEGRITY VERIFIED
=======================================================================
```

### 5.2 Quality Gate Summary
| Suite | Command | Result |
|---|---|---|
| End-to-End Integration Suite | `npm test` | **13/13 Passed (100%)** |
| CORS Preflight & Reflection | `node tests/verifyCors.js` | **4/4 Passed (100%)** |
| Frontend TypeScript Compilation | `cd frontend; npx tsc --noEmit --incremental false` | **0 Errors** |
| Frontend ESLint Code Quality | `cd frontend; npm run lint` | **0 Warnings / 0 Errors** |
| Next.js 16 Production Build | `cd frontend; npm run build` | **8/8 Static Pages + 1 Dynamic BFF Route** |

---

## 6. Known Limitations & Scope Boundaries

1. **In-Memory Rate Limiting**: Request-rate throttling is not yet applied to public proxy traffic; recommended for implementation in Phase 10 enterprise resilience.
2. **TLS / HTTPS Termination**: The service operates as an HTTP/1.1 Layer 7 balancer; SSL/TLS termination is designed to sit in front (e.g. cloud gateway or reverse proxy front-end).
3. **Multi-Algorithm Balancing**: Step 0 focused strictly on security hotfix remediation; multi-algorithm routing (Weighted Round Robin, Least Connections, IP Hash) begins in Phase 9.

---
*End of Step 0 Security Hotfix Report.*
