# Step 1 — Multi-Algorithm Load Balancing Engine Report

**Project:** Node.js Layer 7 HTTP Load Balancer & Real-Time Monitoring Dashboard  
**Phase:** Step 1 — Multi-Algorithm Load Balancing Engine  
**Date:** November 19, 2026  
**Status:** COMPLETE & VERIFIED  

---

## 1. Executive Summary

In Step 1, the Layer 7 HTTP Load Balancer was upgraded from a single, static Round Robin mechanism into a modular, production-grade **Multi-Algorithm Routing Engine**. The system supports eight (8) distinct load-balancing algorithms, capable of dynamic, zero-downtime hot-switching at runtime via administrative API and interactive web dashboard.

### Key Highlights:
- **Modular Strategy Pattern Architecture**: Implemented an extensible strategy pattern where every algorithm implements a strict uniform contract (`BaseStrategy`), isolating routing logic completely from the reverse proxy pipeline.
- **Eight (8) Supported Algorithms**:
  1. Round Robin (Deterministic sequential modulo)
  2. Weighted Round Robin (Smooth Nginx-style interleaving)
  3. Random (Uniform pseudo-random selection)
  4. Weighted Random (Cumulative probability distribution)
  5. Least Connections (Lowest active in-flight request concurrency)
  6. Weighted Least Connections (Concurrency normalized to server capacity)
  7. IP Hash (Deterministic 32-bit FNV-1a client IP hashing)
  8. Consistent Hashing (Virtual-node hash ring with minimal redistribution)
- **Zero-Downtime Hot Runtime Switching**: Swapping active algorithms executes atomically in memory with zero connection resets, packet drops, or process restarts.
- **Eligible Server Pool Enclosure**: All strategies route strictly through `serverPool.getEligibleServers()`. Unhealthy or disabled instances are instantly omitted without memory corruption or ring skew.
- **Secure Administrative APIs**: Added `GET /api/dashboard/algorithm` (telemetry) and `POST /api/dashboard/algorithm` (mutation protected by Step 0 constant-time API key authentication).
- **Modern Interactive Dashboard UI**: Upgraded the Next.js Algorithms page with visual strategy cards, mathematical formulas, complexity analysis, active indicators, and double-confirmation modals before applying live changes.
- **Exhaustive Test Verification**:
  - **12 Deterministic Strategy Unit Tests**: Verified sequences, distributions, smooth interleaving, least connection tie-breakers, IP consistency, hash ring minimal churn, and pool mutations.
  - **14 End-to-End Integration Tests**: Passed all 14 tests covering the complete previous test suite, security controls, and live algorithm switching.

---

## 2. Architecture & Design Patterns

### 2.1 Strategy Pattern Overview

Prior to Step 1, `proxyHandler.js` directly imported `roundRobin.js`. To decouple routing algorithms from the HTTP streaming pipeline, we introduced a modular strategy directory:

```
load-balancer/src/strategies/
├── baseStrategy.js                    # Abstract Base Strategy Contract
├── roundRobinStrategy.js              # 1. Round Robin Strategy
├── weightedRoundRobinStrategy.js      # 2. Smooth Weighted Round Robin Strategy
├── randomStrategy.js                  # 3. Uniform Random Strategy
├── weightedRandomStrategy.js          # 4. Weighted Random Strategy
├── leastConnectionsStrategy.js        # 5. Least Connections Strategy
├── weightedLeastConnectionsStrategy.js# 6. Weighted Least Connections Strategy
├── ipHashStrategy.js                  # 7. IP Hash Strategy
├── consistentHashStrategy.js          # 8. Consistent Hashing (Virtual Node Ring)
└── strategyManager.js                 # Strategy Registry & Hot Switcher
```

```mermaid
classDiagram
    class BaseStrategy {
        <<abstract>>
        +String id
        +String name
        +String description
        +selectNextServer(serverPool, context)* Object
        +onPoolModified() void
        +reset() void
    }

    class RoundRobinStrategy {
        -Number counter
        +selectNextServer(serverPool, context) Object
    }

    class WeightedRoundRobinStrategy {
        -Map currentWeights
        +selectNextServer(serverPool, context) Object
        +reset() void
    }

    class RandomStrategy {
        +selectNextServer(serverPool, context) Object
    }

    class WeightedRandomStrategy {
        +selectNextServer(serverPool, context) Object
    }

    class LeastConnectionsStrategy {
        -Number tieBreakerCounter
        +selectNextServer(serverPool, context) Object
    }

    class WeightedLeastConnectionsStrategy {
        +selectNextServer(serverPool, context) Object
    }

    class IpHashStrategy {
        +selectNextServer(serverPool, context) Object
    }

    class ConsistentHashStrategy {
        -Array ring
        -String cachedFingerprint
        -Number virtualNodesPerWeight
        +selectNextServer(serverPool, context) Object
        +onPoolModified() void
    }

    class StrategyManager {
        -Map strategies
        -String activeAlgorithmId
        +setAlgorithm(algorithmId) BaseStrategy
        +getActiveStrategy() BaseStrategy
        +selectNextServer(serverPool, context) Object
        +notifyPoolModified() void
    }

    BaseStrategy <|-- RoundRobinStrategy
    BaseStrategy <|-- WeightedRoundRobinStrategy
    BaseStrategy <|-- RandomStrategy
    BaseStrategy <|-- WeightedRandomStrategy
    BaseStrategy <|-- LeastConnectionsStrategy
    BaseStrategy <|-- WeightedLeastConnectionsStrategy
    BaseStrategy <|-- IpHashStrategy
    BaseStrategy <|-- ConsistentHashStrategy
    StrategyManager o-- BaseStrategy
```

### 2.2 Strict Decoupling of Proxy Handler

[`load-balancer/src/proxy/proxyHandler.js`](file:///C:/00%20Muhammad%20Hussain/load-balancer/load-balancer/src/proxy/proxyHandler.js) contains **zero algorithm-specific branching**. It extracts the client request context and delegates target selection to the `strategyManager`:

```javascript
// Extract client request context
const clientIp = req.socket.remoteAddress || req.ip;
const targetUrl = req.originalUrl || req.url || "";

// Select eligible backend via active algorithm strategy
const backend = strategyManager.selectNextServer(serverPool, {
  clientIp,
  url: targetUrl,
  method: req.method,
  headers: req.headers
});
```

### 2.3 Pool Mutation Observer Hook

When backend servers are added, updated, removed, enabled, or disabled, `serverPool.js` notifies registered listeners. State-sensitive strategies (such as `WeightedRoundRobinStrategy`'s internal weight tracking and `ConsistentHashStrategy`'s virtual node ring) invalidate their internal caches dynamically without manual intervention.

---

## 3. Comprehensive Algorithm Reference & Analysis

### 1. Round Robin (`round-robin`)

#### How It Works
Round Robin maintains a monotonically increasing sequence counter. For each incoming request, it retrieves the current array of eligible backend servers from the pool and selects the server at index `counter % eligibleServers.length`, then increments the counter.

```
Request 1  -> Server A (index 0)
Request 2  -> Server B (index 1)
Request 3  -> Server C (index 2)
Request 4  -> Server A (index 0)
```

#### Formula
$$\text{selectedServer} = \text{servers}\left[\text{counter} \pmod N\right], \quad \text{counter} \leftarrow \text{counter} + 1$$

#### Trade-offs & Limitations
- **Pros**: Completely deterministic, zero memory overhead, no locks required, perfectly uniform request distribution.
- **Cons**: Assumes all backend servers have identical processing capacity and that all incoming requests consume identical processing time. If one server receives CPU-intensive requests while another receives fast static file requests, load becomes imbalanced.

#### Complexity
- **Time Complexity**: $\mathcal{O}(1)$
- **Space Complexity**: $\mathcal{O}(1)$

#### Workload Fit
- Ideal for **stateless microservices running on identical hardware** (e.g. homogenous Kubernetes pods or container clusters) serving uniform REST API requests with low latency variance.

---

### 2. Weighted Round Robin (`weighted-round-robin`)

#### How It Works
Standard Weighted Round Robin can lead to request clustering (e.g. weights $A:4, B:2, C:1$ would dispatch `A, A, A, A, B, B, C`, subjecting Server A to sudden load bursts).

To prevent this, our engine implements **Smooth Weighted Round Robin (SWRR)** (the algorithm popularized by Nginx):
1. Each server $i$ maintains a runtime variable $\text{currentWeight}_i$, initially 0.
2. For each request:
   - For all servers, add their static weight to $\text{currentWeight}_i$:
     $$\text{currentWeight}_i \leftarrow \text{currentWeight}_i + \text{weight}_i$$
   - Select the server $k$ with the maximum $\text{currentWeight}_k$.
   - Decrement the selected server's $\text{currentWeight}_k$ by the total weight sum $W = \sum \text{weight}$:
     $$\text{currentWeight}_k \leftarrow \text{currentWeight}_k - W$$

For weights $A:4, B:2, C:1$ ($W = 7$), the sequence is smoothly interleaved:
$$\mathbf{A} \rightarrow \mathbf{B} \rightarrow \mathbf{A} \rightarrow \mathbf{C} \rightarrow \mathbf{A} \rightarrow \mathbf{B} \rightarrow \mathbf{A}$$

#### Formula
$$\text{best} = \arg\max_{i} (\text{currentWeight}_i + \text{weight}_i), \quad \text{currentWeight}_{\text{best}} \leftarrow \text{currentWeight}_{\text{best}} - \sum_{j} \text{weight}_j$$

#### Trade-offs & Limitations
- **Pros**: Smooth, burst-free distribution; perfectly respects heterogeneous server capacities over each cycle.
- **Cons**: Requires persistent state tracking per backend node; slightly higher computation per selection ($\mathcal{O}(N)$).

#### Complexity
- **Time Complexity**: $\mathcal{O}(N)$ where $N$ is the count of eligible servers.
- **Space Complexity**: $\mathcal{O}(N)$ to store $\text{currentWeight}$ map.

#### Workload Fit
- Ideal for **heterogeneous server clusters** where hardware specs differ (e.g., legacy bare-metal servers alongside modern high-core cloud instances).

---

### 3. Random (`random`)

#### How It Works
Selects an index uniformly at random between $0$ and $N - 1$ using `Math.random()`.

```
selectedServer = eligibleServers[Math.floor(Math.random() * N)]
```

#### Formula
$$\text{index} = \lfloor \mathcal{U}(0, 1) \times N \rfloor, \quad \text{selectedServer} = \text{servers}[\text{index}]$$

#### Trade-offs & Limitations
- **Pros**: Fully stateless, requires no coordination across threads or processes, zero lock contention.
- **Cons**: Over short intervals or small sample sizes, variance can cause noticeable traffic clustering on individual servers due to Poisson distribution properties.

#### Complexity
- **Time Complexity**: $\mathcal{O}(1)$
- **Space Complexity**: $\mathcal{O}(1)$

#### Workload Fit
- Ideal for **massively distributed, stateless proxies** or edge gateways where synchronizing a shared counter across multiple load-balancer worker processes would introduce mutex or atomic cache-line overhead.

---

### 4. Weighted Random (`weighted-random`)

#### How It Works
Assigns each server a slice of a continuous probability line proportional to its configured weight. Generates a random number in the range $[0, \sum \text{weight})$ and performs a cumulative sum walk until the threshold is crossed.

```
Total Weight = 10 (S1: 1, S2: 3, S3: 6)
Line: [0---S1---1-------S2-------4-------------S3-------------10]
Random value 5.2 falls into S3's segment.
```

#### Formula
$$r \sim \mathcal{U}\left(0, \sum_{i=1}^N \text{weight}_i\right), \quad \text{find } k \text{ such that } \sum_{i=1}^{k-1} \text{weight}_i \le r < \sum_{i=1}^k \text{weight}_i$$

#### Trade-offs & Limitations
- **Pros**: Stateless across requests; naturally converges to target weight ratios over large request volumes.
- **Cons**: Susceptible to short-term probabilistic clustering; linear scan over weights per request.

#### Complexity
- **Time Complexity**: $\mathcal{O}(N)$ (or $\mathcal{O}(\log N)$ with binary prefix-sum search).
- **Space Complexity**: $\mathcal{O}(1)$.

#### Workload Fit
- Ideal for **canary deployments and A/B traffic splitting**, where a small fraction of requests (e.g. 5% or 10%) should be routed to a newly deployed canary instance without maintaining global sequential counters.

---

### 5. Least Connections (`least-connections`)

#### How It Works
Inspects the live `activeRequests` counter of every eligible server in the pool and routes the incoming request to the server with the lowest number of concurrent in-flight requests. If multiple servers share the identical minimum active request count, an internal round-robin tie-breaker distributes traffic among them evenly.

The reverse proxy increments `activeRequests` upon dispatch and decrements it upon response completion, stream abort, or error.

#### Formula
$$\text{selectedServer} = \arg\min_{s \in \text{eligible}} \left( s.\text{activeRequests} \right)$$
$$\text{Tie-break}: \text{tiedServers}\left[\text{counter} \pmod M\right]$$

#### Trade-offs & Limitations
- **Pros**: Highly responsive to server load and real-time latency variations; automatically protects slower or struggling servers from cascading failure.
- **Cons**: Requires accurate in-flight connection tracking. Does not factor in differing server hardware capacities.

#### Complexity
- **Time Complexity**: $\mathcal{O}(N)$ to evaluate minimum concurrency across eligible servers.
- **Space Complexity**: $\mathcal{O}(1)$ auxiliary space.

#### Workload Fit
- Ideal for **long-lived connections and variable-duration transactions** such as database query proxies, report generation services, file uploads/downloads, and WebSockets.

---

### 6. Weighted Least Connections (`weighted-least-connections`)

#### How It Works
Balances concurrency against capacity by evaluating the ratio of active requests to server weight:

$$\text{load ratio} = \frac{\text{activeRequests}}{\text{weight}}$$

To avoid floating-point division inaccuracies and edge cases where weights or active counts are zero, our implementation uses exact **cross-multiplication**:
$$\frac{\text{candActive}}{\text{candWeight}} < \frac{\text{bestActive}}{\text{bestWeight}} \iff \text{candActive} \times \text{bestWeight} < \text{bestActive} \times \text{candWeight}$$

#### Formula
$$\text{selectedServer} = \arg\min_{s \in \text{eligible}} \left( \frac{s.\text{activeRequests}}{s.\text{weight}} \right)$$

#### Trade-offs & Limitations
- **Pros**: The most sophisticated general-purpose algorithm for heterogeneous backend clusters running variable-duration workloads.
- **Cons**: Requires both connection-state tracking and weight configuration; slightly higher CPU cost per routing decision.

#### Complexity
- **Time Complexity**: $\mathcal{O}(N)$.
- **Space Complexity**: $\mathcal{O}(1)$.

#### Workload Fit
- Ideal for **enterprise enterprise microservice architectures** running on mixed server tiers (e.g., 4-core vs. 16-core nodes) handling a mix of short API calls and long-running computational queries.

---

### 7. IP Hash (`ip-hash`)

#### How It Works
Normalizes the client's IP address (stripping IPv4-mapped IPv6 prefixes `::ffff:` and port specifiers) and computes a deterministic 32-bit hash value using the **FNV-1a (Fowler–Noll–Vo)** hash algorithm:

$$\text{hash} = \text{FNV-1a}(\text{normalizedIp})$$
$$\text{selectedServer} = \text{eligibleServers}[\text{hash} \pmod N]$$

Requests from the same client IP consistently map to the identical backend server as long as the eligible server pool remains unchanged.

#### Formula
$$\text{hash} \leftarrow 2166136261, \quad \forall c \in \text{ip}: \text{hash} \leftarrow (\text{hash} \oplus c) \times 16777619$$
$$\text{selectedServer} = \text{servers}\left[\text{hash} \pmod N\right]$$

#### Trade-offs & Limitations
- **Pros**: Provides client session persistence without storing state or session cookies in the load balancer.
- **Cons**: Adding or removing a server changes $N$, causing nearly all client IP mappings to reshuffle ($\sim \frac{N-1}{N}$ keys remapped). Large corporate NAT gateways or proxies (many users sharing one IP) can create hotspotting.

#### Complexity
- **Time Complexity**: $\mathcal{O}(L)$ where $L$ is client IP string length ($\mathcal{O}(1)$ for practical purposes).
- **Space Complexity**: $\mathcal{O}(1)$.

#### Workload Fit
- Ideal for **stateful web applications** relying on local backend in-memory sessions, shopping carts, or local caching that lack a centralized Redis session store.

---

### 8. Consistent Hashing (`consistent-hashing`)

#### How It Works
To solve IP Hash's catastrophic reshuffling problem during server scaling, Consistent Hashing maps both servers and client keys onto a 32-bit circular hash ring $[0, 2^{32} - 1]$.

1. **Virtual Nodes**: Each backend server is allocated multiple virtual replicas on the ring (e.g. 100 virtual nodes per unit of weight) using keys `server-id#vnode-0`, `server-id#vnode-1`, etc.
2. **Ring Lookup**: When a request arrives, the client's IP is hashed. Using **binary search ($\mathcal{O}(\log(N \times V))$)** on the ring tokens, the load balancer finds the first virtual node with a hash $\ge$ the request hash (wrapping around to index 0 if the key exceeds the highest token).
3. **Minimal Key Remapping**: When a new server is added, it only claims tokens from adjacent virtual nodes. Exactly $\sim \frac{1}{N+1}$ of keys are remapped, while all other keys remain mapped to their original servers.

```
                  Token 0
               . - ~ ~ ~ - .
           . '       S1      ' .
       . '                       ' .
      /                             \
     '  S2                       S3  '
    |                 Ring            |
     '                               '
      \                             /
       . '                       . '
           . '       S2      ' .
               . - ~ ~ ~ - .
```

#### Formula
$$\text{Ring} = \text{Sort}\left( \bigcup_{s \in S} \bigcup_{v=0}^{V \times w_s - 1} \{ (\text{FNV-1a}(s.\text{id} \parallel \text{"\#vnode-"} \parallel v), s) \} \right)$$
$$\text{selectedServer} = \text{BinarySearchCeil}(\text{Ring}, \text{FNV-1a}(\text{clientIp})).$$

#### Trade-offs & Limitations
- **Pros**: Guarantees minimal cache invalidation upon server scaling; virtual nodes prevent hash distribution hotspots.
- **Cons**: Ring maintenance overhead during pool modifications; higher memory footprint to store virtual node tokens.

#### Complexity
- **Time Complexity**: $\mathcal{O}(\log(N \times V))$ lookup where $N$ is server count and $V$ is virtual node factor ($V = 100$).
- **Space Complexity**: $\mathcal{O}(N \times V)$ to store the token ring.

#### Workload Fit
- Ideal for **distributed caching tiers (Memcached, Redis clusters), CDN edge nodes, and large-scale stateful microservices** where node restarts or scaling must not flush existing cache hits.

---

## 4. Algorithmic Comparison Matrix

| Algorithm | State Tracking | Weight-Aware | Time Complexity | Space Complexity | Deterministic | Session Affinity | Best For |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Round Robin** | Counter | No | $\mathcal{O}(1)$ | $\mathcal{O}(1)$ | Yes | No | Homogeneous REST APIs |
| **Weighted Round Robin** | Current Weights | Yes | $\mathcal{O}(N)$ | $\mathcal{O}(N)$ | Yes | No | Heterogeneous hardware |
| **Random** | None | No | $\mathcal{O}(1)$ | $\mathcal{O}(1)$ | No | No | Distributed multi-core proxies |
| **Weighted Random** | None | Yes | $\mathcal{O}(N)$ | $\mathcal{O}(1)$ | No | No | Canary deployments & A/B tests |
| **Least Connections** | Active Concurrency | No | $\mathcal{O}(N)$ | $\mathcal{O}(1)$ | Semi | No | Long-lived / variable transactions |
| **Weighted Least Connections** | Active Concurrency | Yes | $\mathcal{O}(N)$ | $\mathcal{O}(1)$ | Semi | No | Enterprise mixed-hardware tiers |
| **IP Hash** | None | No | $\mathcal{O}(1)$ | $\mathcal{O}(1)$ | Yes | Yes (Static Pool) | In-memory session affinity |
| **Consistent Hashing** | Virtual Node Ring | Yes | $\mathcal{O}(\log(NV))$ | $\mathcal{O}(NV)$ | Yes | Yes (Dynamic Pool)| Distributed cache & CDN routing |

---

## 5. API Endpoints

### 5.1 Retrieve Algorithm Configuration
* **Endpoint**: `GET /api/dashboard/algorithm`
* **Access**: Public / Read-Only Telemetry
* **Response `200 OK`**:
```json
{
  "success": true,
  "message": "Algorithm configuration retrieved successfully",
  "data": {
    "activeAlgorithm": "round-robin",
    "supportedAlgorithms": [
      {
        "id": "round-robin",
        "name": "Round Robin",
        "description": "Distributes requests sequentially in circular order.",
        "formula": "selectedServer = eligibleServers[counter++ % N]",
        "workloadFit": "Ideal for stateless services on identical hardware..."
      },
      ...
    ]
  }
}
```

### 5.2 Switch Active Algorithm at Runtime
* **Endpoint**: `POST /api/dashboard/algorithm`
* **Access**: Protected (Requires Step 0 `x-api-key` or `Authorization: Bearer <key>`)
* **Request Body**:
```json
{
  "algorithm": "least-connections"
}
```
* **Response `200 OK`**:
```json
{
  "success": true,
  "message": "Load-balancing algorithm switched to 'Least Connections' successfully",
  "data": {
    "activeAlgorithm": "least-connections",
    "name": "Least Connections",
    "description": "Routes incoming traffic to the server with the lowest active in-flight requests."
  }
}
```
* **Validation Errors (`400 Bad Request`)**:
  - Empty body / missing `algorithm`: `"Field 'algorithm' is required and must be a non-empty string"`
  - Unsupported algorithm: `"Unsupported algorithm 'quantum-routing'. Supported: round-robin, weighted-round-robin, random, weighted-random, least-connections, weighted-least-connections, ip-hash, consistent-hashing"`
* **Authentication Errors (`401 Unauthorized`)**:
  - Missing or invalid administrative credentials.

---

## 6. Frontend Dashboard Upgrade

The Next.js App Router Algorithms page ([`frontend/src/app/(dashboard)/algorithms/page.tsx`](file:///C:/00%20Muhammad%20Hussain/load-balancer/frontend/src/app/(dashboard)/algorithms/page.tsx)) was upgraded:

1. **Active Strategy Highlight**: A hero summary card shows the currently active strategy in production with its selection model and complexity metrics.
2. **Visual Strategy Grid**: Displays interactive cards for all eight algorithms containing:
   - Strategy title, category badge, and custom iconography.
   - Mathematical formula and working principle in high-contrast code blocks.
   - Ideal Workload Fit callout explaining real-world suitability.
   - Big-O Time & Space complexity badges.
3. **Double-Confirmation Modal**: Clicking "Switch to Strategy" opens a modal explaining the immediate production traffic implications, preventing accidental switches.
4. **Resilient Feedback & States**: Incorporates loading skeletons, error retry banners, and auto-dismissing success notifications.

---

## 7. Verification & Test Results

### 7.1 Strategy Unit Test Suite (`tests/strategyTest.js`)
* **Status**: 12/12 PASSED (100%)
* **Coverage**:
  1. Round Robin: Deterministic sequential modulo distribution (Passed)
  2. Round Robin: Empty eligible pool returns null (Passed)
  3. Weighted Round Robin: Exact ratio and smooth interleaving (Weights 4:2:1) (Passed)
  4. Weighted Round Robin: Dynamic weight update readjusts smoothly (Passed)
  5. Random: Selection validity within eligible pool (Passed)
  6. Weighted Random: Probabilistic distribution matches weight ratios (1:3:6) (Passed)
  7. Least Connections: Routes to lowest activeRequests with RR tie-breaker (Passed)
  8. Weighted Least Connections: Routes to lowest activeRequests/weight ratio (Passed)
  9. IP Hash: Deterministic consistent client IP routing (Passed)
  10. Consistent Hashing: Minimal redistribution upon backend addition (Passed)
  11. Exclusion: Unhealthy and disabled servers are excluded across all algorithms (Passed)
  12. Strategy Manager: Runtime switching, listing, and unsupported validation (Passed)

### 7.2 Full Integration Test Suite (`tests/integrationTest.js`)
* **Status**: 14/14 PASSED (100%)
* **Summary Table**:

| Test ID | Test Name | Key Verifications | Result |
| :--- | :--- | :--- | :--- |
| **Test 1** | Backend Startup & Direct `/health` Contract | Health status across ports 8001, 8002, 8003 | **PASS** |
| **Test 2** | LB Startup & CORS Middleware | Preflight headers, `x-client`, `x-api-key`, overview | **PASS** |
| **Test 3** | Round Robin Distribution | Deterministic sequence over 9 requests | **PASS** |
| **Test 4** | Unhealthy Server Exclusion | Automatic node removal from rotation | **PASS** |
| **Test 5** | Automatic Recovery & Healing | Node re-entry without restart | **PASS** |
| **Test 6** | Administrative Enable/Disable | Manual maintenance isolation | **PASS** |
| **Test 7** | Concurrency & In-Flight Tracking | Concurrent requests and active count isolation | **PASS** |
| **Test 8** | Traffic Spikes & Connection Saturation | Burst traffic resilience and zero drops | **PASS** |
| **Test 9** | Error Handling & Validation | 404, 400, 504 Gateway Timeout, 503 No Backends | **PASS** |
| **Test 10**| Dashboard APIs & Filtering | Pagination metadata and metrics isolation | **PASS** |
| **Test 11**| Dynamic Server Pool Management | CRUD operations and collision rejection | **PASS** |
| **Test 12**| Backend Behavior Simulation | Injected delay, simulated failure, auto recovery | **PASS** |
| **Test 13**| Security Hotfix Verification | Path traversal, encoded `/_*`, SSRF, API auth | **PASS** |
| **Test 14**| Multi-Algorithm Engine & Runtime Switching | `GET/POST /algorithm`, auth, validation, live switching, IP consistency | **PASS** |

---

## 8. Conclusion

Step 1 has delivered a modular, resilient multi-algorithm engine. The load balancer can adapt to diverse application requirements—from stateless REST APIs (Round Robin, Random) and heterogeneous computing environments (Weighted Round Robin, Weighted Least Connections) to streaming connections (Least Connections) and cache-sensitive architectures (IP Hash, Consistent Hashing).
