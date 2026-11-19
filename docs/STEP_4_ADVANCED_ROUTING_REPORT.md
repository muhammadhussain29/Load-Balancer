# Step 4 — Advanced HTTP Routing and Session Affinity Report

**Project:** Node.js Layer 7 HTTP Load Balancer & Real-Time Monitoring Dashboard  
**Phase:** Step 4 — Advanced Application-Layer Routing & Session Affinity  
**Date:** November 19, 2026  
**Status:** COMPLETE & VERIFIED  

---

## 1. Executive Summary

In Step 4, enterprise-grade **Application-Layer (Layer 7) Request Routing** and **Cryptographic Session Affinity (Sticky Sessions)** were added to the Node.js reverse proxy engine.

This enhancement introduces a clear separation of concerns:
1. **Routing Decision Layer** (`RouteRuleEngine`): Examines incoming HTTP request metadata (URL path, HTTP headers, Host header) against a prioritized rule set to determine the target logical **Backend Group** (`default`, `users`, `products`, `special`).
2. **Session Affinity Layer** (`SessionAffinityManager`): Decodes and validates tamper-resistant HMAC-SHA256 signed session cookies to preserve client-to-backend node attachment across stateful interactions.
3. **Load Balancing Engine** (`StrategyManager`): Operates downstream on the resolved and filtered pool slice using any of the 8 selectable load balancing algorithms.

```
Incoming Client Request
        │
        ▼
┌────────────────────────────────────────────────────────┐
│               Layer 7 Routing Decision                │
│  - Path Matching (safe prefix, exact)                  │
│  - Header Matching (case-insensitive, prefix, regex)   │
│  - Host Matching (port-stripped domain routing)        │
│  - Ascending Priority Order (#1 first)                 │
└────────────────────────────────────────────────────────┘
        │
        ▼
   Target Group Resolved (e.g., "users")
        │
   Affinity Enabled?
     ├── YES ──> Check Cookie (HMAC-SHA256 valid? Node eligible?)
     │             ├── Valid ──> Route to Bound Backend Node
     │             └── Invalid/Unhealthy ──> Fallback & Issue Fresh Cookie
     │
     └── NO  ──> Proceed to Strategy Engine
        │
        ▼
┌────────────────────────────────────────────────────────┐
│               Load Balancing Strategy                  │
│  - Round Robin, Least Connections, Weighted, Hashing   │
│  - Filtered to healthy, enabled, circuit-closed nodes  │
└────────────────────────────────────────────────────────┘
        │
        ▼
 Upstream Backend Dispatch (with Set-Cookie if newly assigned)
```

---

## 2. Routing Precedence & Decision Engine

### 2.1 Request Routing Pipeline

```mermaid
flowchart TD
    Req[Incoming HTTP Request] --> MatchLoop{Iterate Rules in Priority Order}
    MatchLoop -->|Check Rule i| TestCriteria{Rule Enabled & Criteria Matches?}
    TestCriteria -->|Yes| CheckAffinity{Affinity Enabled on Rule?}
    TestCriteria -->|No / Next Rule| MoreRules{More Rules?}
    MoreRules -->|Yes| MatchLoop
    MoreRules -->|No| DefaultGroup[Route to 'default' Backend Group]

    CheckAffinity -->|Yes| ParseCookie{Parse LB_AFFINITY Cookie}
    CheckAffinity -->|No| Balancer[Select Node via Active Algorithm]

    ParseCookie -->|Valid HMAC & Node Healthy| BoundNode[Dispatch to Bound Node]
    ParseCookie -->|Tampered / Expired / Unhealthy| FallbackSelect[Select New Node via Algorithm]
    FallbackSelect --> SignCookie[Issue Fresh HMAC-SHA256 Signed Cookie]
    SignCookie --> SetHeader[Attach Set-Cookie Header to Response]
    SetHeader --> BoundNode

    DefaultGroup --> Balancer
    Balancer --> Dispatch[Forward Request to Target Server]
    BoundNode --> Dispatch
```

### 2.2 Matching Criteria Specifications

#### 1. Path-Based Routing
- **Exact Path (`exact`)**: Requires a 100% character match against normalized URI pathname (`/api/v1/auth` == `/api/v1/auth`). Query strings and fragments are stripped prior to comparison.
- **Prefix Path (`prefix`)**: Implements strict boundary checking. A prefix `/api/users` matches:
  - Exact: `/api/users`
  - Subpaths: `/api/users/profile`, `/api/users/123/edit`
  - **Rejection of Trailing Suffixes**: Does **not** match `/api/users-evil` or `/api/users123` because the boundary character following the prefix must be a `/` or end-of-string.
- **Path Traversal Protection**: Any path containing decoded or URL-encoded path traversals (`..`, `%2e%2e`, `//`) is normalized and checked against the security boundary before rule evaluation.

#### 2. Header-Based Routing
- **Case-Insensitivity**: Compliant with RFC 7230, HTTP header names are normalized to lowercase prior to inspection.
- **Exact Match (`exact`)**: Case-sensitive or exact string equality against the header value.
- **Prefix Match (`prefix`)**: Matches values starting with the specified prefix (e.g. `Bearer admin_`).
- **Regular Expression (`regex`)**: Allows safe, bounded pattern matching (e.g. `^v[2-9]`). Regex patterns are validated for syntax upon rule creation and guarded against catastrophic backtracking.

#### 3. Host-Based Routing
- **Port Stripping**: Incoming `Host` headers often include destination ports in local testing or proxy forwarding (e.g. `api.example.com:9000` or `localhost:9000`). The router automatically strips port suffixes to guarantee deterministic host resolution.
- **Exact Host (`exact`)**: Maps hostnames strictly (e.g. `api.example.com` -> `users` group).
- **Domain Suffix (`suffix`)**: Matches domain trees (e.g. `*.example.com` or `.internal.net`).

### 2.3 Priority Ordering & Conflict Resolution
- Every rule carries an explicit integer `priority` (e.g. `10`, `20`, `30`).
- Rules evaluate strictly in ascending order: **lower numerical value = higher priority** (Priority 1 executes before Priority 2).
- **First-Match-Wins**: As soon as a rule's criteria evaluate to `true`, evaluation terminates and the target group is committed.
- **Conflict Prevention**:
  - The engine tracks priority collisions and path collisions.
  - Creation or update APIs issue descriptive warnings if duplicate paths or conflicting priorities are detected.
  - A dedicated `POST /api/dashboard/routes/reorder` endpoint allows operators to reorder the entire rule chain safely in an atomic transaction.

---

## 3. Cryptographic Session Affinity (Sticky Sessions)

### 3.1 Cookie Security Architecture

To support stateful workloads (e.g., user sessions, WebSocket handshakes, in-memory shopping carts) without relying on synchronized distributed storage, the load balancer implements a **secure, client-side signed cookie mechanism**.

```
┌────────────────────────────────────────────────────────────────────────┐
│                        LB_AFFINITY Cookie Format                       │
│                                                                        │
│   "server-1.1763556480000.4a8f9c1b3e2a7d6e5f8a0b1c2d3e4f5a..."        │
│   └───────┘ └───────────┘ └──────────────────────────────────────┘     │
│   Server ID   Unix Epoch             HMAC-SHA256 Signature             │
│                Timestamp         (ServerId + "." + Timestamp)          │
└────────────────────────────────────────────────────────────────────────┘
```

#### Key Guarantees:
1. **Tamper Resistance via HMAC-SHA256**:
   - The payload consists of `<serverId>.<timestamp>`.
   - The signature is calculated using Node.js native `crypto.createHmac("sha256", secretKey)`.
   - Any client-side modification to the server ID or timestamp invalidates the signature immediately.
2. **Timing-Safe Constant-Time Verification**:
   - Signature comparison uses `crypto.timingSafeEqual(bufferA, bufferB)`.
   - Prevents side-channel timing attacks that could reveal secret key bytes.
3. **Expiration & Re-Keying (TTL Enforcement)**:
   - Every cookie includes an issuance timestamp in milliseconds.
   - If `Date.now() - timestamp > ttlSeconds * 1000`, the cookie is rejected as expired, and a fresh session cookie is generated.
4. **Cookie Security Flags**:
   - Emits `HttpOnly; Path=/; SameSite=Lax`.
   - Emits `Secure` flag when running over TLS / HTTPS.

### 3.2 Backend Eligibility Validation & Fallback Lifecycle

A critical vulnerability in naive sticky session implementations is **blackholing traffic** when an assigned backend crashes, becomes unhealthy, or enters maintenance.

The `SessionAffinityManager` actively queries the live `ServerPool` before honoring any cookie:
- **Server Existence**: Confirms the node ID exists in the pool.
- **Group Membership**: Confirms the node belongs to the target backend group.
- **Health State**: Must have `server.healthy === true`.
- **Administrative State**: Must have `server.enabled === true`.
- **Maintenance State**: Must have `server.draining === false`.
- **Circuit State**: Must have `server.circuitBreaker.getState() !== "OPEN"`.

```mermaid
sequenceDiagram
    autonumber
    actor Client
    participant Proxy as Reverse Proxy & RouteEngine
    participant Affinity as SessionAffinityManager
    participant Pool as ServerPool
    participant Node1 as Backend (server-1)
    participant Node2 as Backend (server-2)

    Note over Client,Proxy: Initial Request (No Cookie)
    Client->>Proxy: GET /api/users
    Proxy->>Proxy: Matches Rule 1 (Group: "users", Affinity: ON)
    Proxy->>Affinity: resolveStickyBackend(req) -> null
    Proxy->>Pool: Select healthy server in "users" group
    Pool-->>Proxy: server-1 selected
    Proxy->>Affinity: createSignedCookie("server-1", 3600)
    Affinity-->>Proxy: LB_AFFINITY=server-1.timestamp.hmac
    Proxy->>Node1: Forward GET /api/users
    Node1-->>Proxy: 200 OK
    Proxy-->>Client: 200 OK + Set-Cookie: LB_AFFINITY=...

    Note over Client,Proxy: Subsequent Request (Sticky)
    Client->>Proxy: GET /api/users (Cookie: LB_AFFINITY=server-1...)
    Proxy->>Affinity: validateCookie(cookie)
    Affinity->>Affinity: timingSafeEqual HMAC verification (Valid)
    Affinity->>Pool: Is server-1 healthy, enabled, closed circuit?
    Pool-->>Affinity: Yes (Eligible)
    Affinity-->>Proxy: server-1
    Proxy->>Node1: Forward GET /api/users
    Node1-->>Client: 200 OK

    Note over Client,Proxy: Node Failure / Draining Scenario
    Node1--xPool: server-1 Crashes / Marked Draining
    Client->>Proxy: GET /api/users (Cookie: LB_AFFINITY=server-1...)
    Proxy->>Affinity: validateCookie(cookie) -> server-1
    Affinity->>Pool: Is server-1 healthy & eligible?
    Pool-->>Affinity: False (Unhealthy / Draining)
    Affinity-->>Proxy: null (Fallback Triggered)
    Proxy->>Pool: Select next healthy server in "users" group
    Pool-->>Proxy: server-2 selected
    Proxy->>Affinity: createSignedCookie("server-2", 3600)
    Proxy->>Node2: Forward GET /api/users
    Node2-->>Proxy: 200 OK
    Proxy-->>Client: 200 OK + Set-Cookie: LB_AFFINITY=server-2... (Re-bound)
```

---

## 4. Backend Groups Abstraction

Routing rules do not point to physical servers directly. Instead, they target **Backend Groups**:
- `default`: General fallback pool containing primary nodes (`server-1`, `server-2`, `server-3`).
- `users`: High-capacity group dedicated to user accounts and authentication traffic (`server-1`, `server-2`).
- `products`: Product catalog and inventory endpoints (`server-2`, `server-3`).
- `special`: VIP, canary, or beta releases (`server-3`).

### Group Invariants:
- Groups can share physical server instances (multi-tenancy).
- The `default` group is protected and cannot be deleted.
- If a group has no healthy servers available, the engine automatically attempts to dispatch to the group's configured `fallbackGroup` (or `default`).

---

## 5. Protected Management APIs

All routing and group management endpoints are guarded by the `requireAdminAuth` middleware implemented in Step 0:

| Method | Endpoint | Description | Auth Required |
|---|---|---|---|
| `GET` | `/api/dashboard/routes` | Lists all routing rules with statistics | Yes (`x-api-key`) |
| `POST` | `/api/dashboard/routes` | Creates a new routing rule | Yes (`x-api-key`) |
| `GET` | `/api/dashboard/routes/:id` | Retrieves a specific routing rule | Yes (`x-api-key`) |
| `PUT` | `/api/dashboard/routes/:id` | Updates an existing routing rule | Yes (`x-api-key`) |
| `DELETE` | `/api/dashboard/routes/:id` | Deletes a routing rule | Yes (`x-api-key`) |
| `POST` | `/api/dashboard/routes/reorder`| Atomically reorders rule priority list | Yes (`x-api-key`) |
| `GET` | `/api/dashboard/backend-groups`| Lists all backend groups and server mappings | Yes (`x-api-key`) |
| `POST` | `/api/dashboard/backend-groups`| Creates a new logical backend group | Yes (`x-api-key`) |
| `PUT` | `/api/dashboard/backend-groups/:name` | Updates backend group members/fallback | Yes (`x-api-key`) |
| `DELETE`| `/api/dashboard/backend-groups/:name` | Deletes a custom backend group | Yes (`x-api-key`) |

---

## 6. Frontend Management Dashboard

A full-featured routing rules control center was developed in Next.js at `/routing`:

1. **Topology Overview**:
   - Real-time visualization cards for all Backend Groups displaying server counts, healthy node ratios, and active member chips.
2. **KPI Header Cards**:
   - Total Rules, Active Rules count with percentage indicator, Backend Groups count, and Sticky Sessions count.
3. **Prioritized Rule Table**:
   - Color-coded badges for Rule Types: `PATH` (Blue), `HEADER` (Purple), `HOST` (Emerald).
   - Match criteria visualizer: shows path prefixes, exact headers, regex patterns, or host domains.
   - Priority reordering controls: instantaneous Up/Down priority rank adjustment.
   - Live enabled/disabled power toggle.
4. **Create & Edit Rule Modal**:
   - Interactive form supporting Path, Header, and Host types.
   - Dynamic validation with real-time collision warnings.
   - Toggleable Session Affinity configuration (Cookie name, TTL in seconds).
5. **Delete Confirmation Dialog**:
   - Safe modal warning operators that deleted rules will cause traffic to fall back to the default server pool.

---

## 7. Trade-offs, Edge Cases & Security Analysis

### 7.1 Cookie Affinity vs. IP-Hash
| Feature | Signed Cookie Affinity (`LB_AFFINITY`) | IP Hash (`ip-hash`) |
|---|---|---|
| **Behind Shared NAT / Corporate Proxies** | **Per-Client Session Isolation**: Different browsers behind one public IP get assigned to different backends. | **Severe Load Skew**: Thousands of users on one corporate IP concentrate on a single backend node. |
| **Mobile Roaming (WiFi ⇄ 5G)** | **Session Continuity**: Cookie remains valid across client IP address changes. | **Session Dropped**: Changing IP forces re-hash to a completely different server. |
| **Client Requirement** | Requires client to support and return HTTP cookies (browsers, mobile SDKs). | Works with non-cookie clients (raw IoT, curl). |
| **Node Addition / Removal** | Zero impact on other existing sessions; unaffected sessions remain pinned. | May cause hash redistribution across unrelated sessions. |

### 7.2 Security Considerations
- **No Client Identifier Trust**: The load balancer does not trust arbitrary backend IDs sent by clients. If a client attempts to forge `LB_AFFINITY=evil-host.timestamp.sig`, the signature validation fails, and the cookie is discarded.
- **Constant-Time Verification**: Prevents byte-by-byte timing attacks on HMAC signatures.
- **Path Traversal Shield**: All incoming request paths are sanitized through Node.js URL normalization prior to matching, blocking bypasses such as `/api/users/../admin` or encoded `%2e%2e`.

---

## 8. Test Verification Matrix

### 8.1 Unit Tests (`tests/routingTest.js`)
All 10 test suites pass with 100% assertions satisfied:
1. `PASS`: Path Matching: Exact and safe boundary prefix evaluation
2. `PASS`: Header Matching: Case-insensitivity, prefix, and regex support
3. `PASS`: Host Matching: Host header evaluation with port stripping
4. `PASS`: Priority Ordering: First matching rule takes precedence
5. `PASS`: Fallback: Unmatched requests route to default backend group
6. `PASS`: Session Affinity: Cryptographic HMAC signature and persistent routing
7. `PASS`: Session Affinity: Tampered signatures and expired cookies are rejected
8. `PASS`: Session Affinity: Gracefully falls back when assigned backend becomes unavailable
9. `PASS`: Validation & Security: Malformed rules and path traversals are rejected
10. `PASS`: Backend Groups: Creation, update, and protected deletion rules

### 8.2 End-to-End Integration Suite (`tests/integrationTest.js`)
- `Test 17`: Live HTTP verification through reverse proxy:
  - Unauthorized rule management rejected (`401 Unauthorized`).
  - Path-based routing `/api/users` routes exclusively to `users` group (`server-1` & `server-2`).
  - Header-based routing `x-tenant-tier: enterprise` routes exclusively to `special` group (`server-3`).
  - Session affinity sets valid `LB_AFFINITY` cookie on initial request.
  - Subsequent requests with cookie consistently attach to the exact same backend node.
  - Tampered cookie (`LB_AFFINITY=tampered...`) is rejected and seamlessly falls back without request failure.
  - Disabling the bound backend triggers immediate zero-downtime fallback to an alternate healthy node and updates the client's cookie.

### 8.3 Complete Test Suite Status
```
=======================================================================
 ALL 17 TESTS PASSED SUCCESSFULLY! (17/17)
 ALL 42 UNIT TESTS PASSED (10 Routing + 11 Reliability + 12 Strategy + 9 Load Test)
=======================================================================
```

---

## 9. Conclusion

Step 4 delivers a robust, secure, and production-ready Application-Layer Routing Engine and Cryptographic Sticky Sessions implementation for the Node.js Layer 7 Load Balancer. All objectives have been achieved without breaking existing features or introducing external proxy dependencies.
