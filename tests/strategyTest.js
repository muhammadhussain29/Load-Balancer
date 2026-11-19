import assert from "node:assert";
import { RoundRobinStrategy } from "../load-balancer/src/strategies/roundRobinStrategy.js";
import { WeightedRoundRobinStrategy } from "../load-balancer/src/strategies/weightedRoundRobinStrategy.js";
import { RandomStrategy } from "../load-balancer/src/strategies/randomStrategy.js";
import { WeightedRandomStrategy } from "../load-balancer/src/strategies/weightedRandomStrategy.js";
import { LeastConnectionsStrategy } from "../load-balancer/src/strategies/leastConnectionsStrategy.js";
import { WeightedLeastConnectionsStrategy } from "../load-balancer/src/strategies/weightedLeastConnectionsStrategy.js";
import { IpHashStrategy } from "../load-balancer/src/strategies/ipHashStrategy.js";
import { ConsistentHashStrategy } from "../load-balancer/src/strategies/consistentHashStrategy.js";
import { StrategyManager } from "../load-balancer/src/strategies/strategyManager.js";

/**
 * Mock Server Pool simulating the ServerPool class.
 */
class MockServerPool {
  constructor(servers = []) {
    this.servers = servers.map((s) => ({
      server_id: s.server_id,
      host: s.host || "127.0.0.1",
      port: s.port || 8000,
      weight: s.weight !== undefined ? s.weight : 1,
      activeRequests: s.activeRequests !== undefined ? s.activeRequests : 0,
      healthy: s.healthy !== undefined ? s.healthy : true,
      enabled: s.enabled !== undefined ? s.enabled : true
    }));
  }

  getEligibleServers() {
    return this.servers.filter((s) => s.healthy && s.enabled);
  }

  getAllServers() {
    return this.servers;
  }
}

// Test reporting helper
const results = [];
function test(name, fn) {
  try {
    fn();
    results.push({ name, passed: true });
    console.log(`  PASS: ${name}`);
  } catch (err) {
    results.push({ name, passed: false, error: err.message });
    console.error(`  FAIL: ${name}`);
    console.error(`        ${err.message}`);
  }
}

console.log("\n=======================================================");
console.log("  STEP 1: DETERMINISTIC STRATEGY TEST SUITE");
console.log("=======================================================\n");

// 1. Round Robin
test("Round Robin: Deterministic sequential modulo distribution", () => {
  const strategy = new RoundRobinStrategy();
  const pool = new MockServerPool([
    { server_id: "s1" },
    { server_id: "s2" },
    { server_id: "s3" }
  ]);

  const selections = [];
  for (let i = 0; i < 6; i++) {
    const s = strategy.selectNextServer(pool);
    selections.push(s.server_id);
  }

  assert.deepStrictEqual(
    selections,
    ["s1", "s2", "s3", "s1", "s2", "s3"],
    "Should select sequentially in modulo order"
  );
});

test("Round Robin: Empty eligible pool returns null", () => {
  const strategy = new RoundRobinStrategy();
  const pool = new MockServerPool([]);
  assert.strictEqual(strategy.selectNextServer(pool), null);
});

// 2. Weighted Round Robin (Smooth WRR)
test("Weighted Round Robin: Exact ratio and smooth interleaving (Weights 4:2:1)", () => {
  const strategy = new WeightedRoundRobinStrategy();
  const pool = new MockServerPool([
    { server_id: "s1", weight: 4 },
    { server_id: "s2", weight: 2 },
    { server_id: "s3", weight: 1 }
  ]);

  const selections = [];
  // In one complete cycle of sum(weights) = 7:
  for (let i = 0; i < 7; i++) {
    const s = strategy.selectNextServer(pool);
    selections.push(s.server_id);
  }

  // Smooth WRR for weights 4, 2, 1 produces: s1, s2, s1, s3, s1, s2, s1
  assert.deepStrictEqual(
    selections,
    ["s1", "s2", "s1", "s3", "s1", "s2", "s1"],
    "Should interleave smoothly without clustering highest weight"
  );

  const counts = { s1: 0, s2: 0, s3: 0 };
  for (const id of selections) counts[id]++;
  assert.strictEqual(counts.s1, 4);
  assert.strictEqual(counts.s2, 2);
  assert.strictEqual(counts.s3, 1);
});

test("Weighted Round Robin: Dynamic weight update readjusts smoothly", () => {
  const strategy = new WeightedRoundRobinStrategy();
  const pool = new MockServerPool([
    { server_id: "s1", weight: 3 },
    { server_id: "s2", weight: 1 }
  ]);

  // Run 4 selections: s1, s1, s2, s1
  for (let i = 0; i < 4; i++) strategy.selectNextServer(pool);

  // Dynamically update weights: invert to 1:3
  pool.servers[0].weight = 1;
  pool.servers[1].weight = 3;
  strategy.reset();

  const selections = [];
  for (let i = 0; i < 4; i++) {
    selections.push(strategy.selectNextServer(pool).server_id);
  }

  const counts = { s1: 0, s2: 0 };
  for (const id of selections) counts[id]++;
  assert.strictEqual(counts.s1, 1);
  assert.strictEqual(counts.s2, 3);
});

// 3. Random Strategy
test("Random: Selection validity within eligible pool", () => {
  const strategy = new RandomStrategy();
  const pool = new MockServerPool([
    { server_id: "s1" },
    { server_id: "s2" },
    { server_id: "s3" }
  ]);

  const validIds = new Set(["s1", "s2", "s3"]);
  const counts = { s1: 0, s2: 0, s3: 0 };

  for (let i = 0; i < 3000; i++) {
    const s = strategy.selectNextServer(pool);
    assert.ok(validIds.has(s.server_id), "Selection must be an eligible server");
    counts[s.server_id]++;
  }

  // Each should get ~1000 (roughly 33.3%, test with wide tolerance 700-1300)
  assert.ok(counts.s1 > 700 && counts.s1 < 1300, `s1 count (${counts.s1}) out of range`);
  assert.ok(counts.s2 > 700 && counts.s2 < 1300, `s2 count (${counts.s2}) out of range`);
  assert.ok(counts.s3 > 700 && counts.s3 < 1300, `s3 count (${counts.s3}) out of range`);
});

// 4. Weighted Random Strategy
test("Weighted Random: Probabilistic distribution matches weight ratios (1:3:6)", () => {
  const strategy = new WeightedRandomStrategy();
  const pool = new MockServerPool([
    { server_id: "s1", weight: 1 },
    { server_id: "s2", weight: 3 },
    { server_id: "s3", weight: 6 }
  ]);

  const counts = { s1: 0, s2: 0, s3: 0 };
  const N = 10000;

  for (let i = 0; i < N; i++) {
    const s = strategy.selectNextServer(pool);
    counts[s.server_id]++;
  }

  const pct1 = (counts.s1 / N) * 100;
  const pct2 = (counts.s2 / N) * 100;
  const pct3 = (counts.s3 / N) * 100;

  // Expected: s1 ~ 10%, s2 ~ 30%, s3 ~ 60% (tolerance ±3.5%)
  assert.ok(Math.abs(pct1 - 10) < 3.5, `s1 pct ${pct1.toFixed(1)}% not close to 10%`);
  assert.ok(Math.abs(pct2 - 30) < 3.5, `s2 pct ${pct2.toFixed(1)}% not close to 30%`);
  assert.ok(Math.abs(pct3 - 60) < 3.5, `s3 pct ${pct3.toFixed(1)}% not close to 60%`);
});

// 5. Least Connections Strategy
test("Least Connections: Routes to lowest activeRequests with RR tie-breaker", () => {
  const strategy = new LeastConnectionsStrategy();
  const pool = new MockServerPool([
    { server_id: "s1", activeRequests: 10 },
    { server_id: "s2", activeRequests: 2 },
    { server_id: "s3", activeRequests: 5 }
  ]);

  // First pick: s2 (activeRequests=2)
  const pick1 = strategy.selectNextServer(pool);
  assert.strictEqual(pick1.server_id, "s2");

  // Tie test: s1 and s2 both at 2 activeRequests
  pool.servers[0].activeRequests = 2; // s1 = 2, s2 = 2, s3 = 5
  const tiePick1 = strategy.selectNextServer(pool);
  const tiePick2 = strategy.selectNextServer(pool);

  // Tie-breaker alternates between s1 and s2
  assert.deepStrictEqual(
    [tiePick1.server_id, tiePick2.server_id].sort(),
    ["s1", "s2"],
    "Should round-robin among tied servers"
  );
});

// 6. Weighted Least Connections Strategy
test("Weighted Least Connections: Routes to lowest activeRequests/weight ratio", () => {
  const strategy = new WeightedLeastConnectionsStrategy();
  const pool = new MockServerPool([
    { server_id: "s1", weight: 1, activeRequests: 3 }, // ratio = 3 / 1 = 3.0
    { server_id: "s2", weight: 4, activeRequests: 6 }, // ratio = 6 / 4 = 1.5 -> LOWEST
    { server_id: "s3", weight: 2, activeRequests: 5 }  // ratio = 5 / 2 = 2.5
  ]);

  const pick = strategy.selectNextServer(pool);
  assert.strictEqual(
    pick.server_id,
    "s2",
    "Should pick s2 because activeRequests/weight (1.5) is lowest"
  );
});

// 7. IP Hash Strategy
test("IP Hash: Deterministic consistent client IP routing", () => {
  const strategy = new IpHashStrategy();
  const pool = new MockServerPool([
    { server_id: "s1" },
    { server_id: "s2" },
    { server_id: "s3" }
  ]);

  // Same IP must always route to same server
  const clientA = "192.168.1.100";
  const firstServerA = strategy.selectNextServer(pool, { clientIp: clientA }).server_id;

  for (let i = 0; i < 50; i++) {
    const s = strategy.selectNextServer(pool, { clientIp: clientA });
    assert.strictEqual(s.server_id, firstServerA, "Must route consistently for clientA");
  }

  // IPv6 mapped IPv4 normalization test
  const normalizedServer = strategy.selectNextServer(pool, { clientIp: "::ffff:192.168.1.100" }).server_id;
  assert.strictEqual(normalizedServer, firstServerA, "IPv4-mapped IPv6 must map identically to plain IPv4");
});

// 8. Consistent Hashing Strategy
test("Consistent Hashing: Minimal redistribution upon backend addition", () => {
  const strategy = new ConsistentHashStrategy({ virtualNodes: 160 });
  const pool3 = new MockServerPool([
    { server_id: "s1" },
    { server_id: "s2" },
    { server_id: "s3" }
  ]);

  // Route 1000 distinct IP keys on 3 servers
  const testIps = [];
  for (let i = 1; i <= 1000; i++) {
    testIps.push(`10.0.${Math.floor(i / 256)}.${i % 256}`);
  }

  const initialMapping = new Map();
  for (const ip of testIps) {
    const s = strategy.selectNextServer(pool3, { clientIp: ip });
    initialMapping.set(ip, s.server_id);
  }

  // Now expand server pool with 4th server
  const pool4 = new MockServerPool([
    { server_id: "s1" },
    { server_id: "s2" },
    { server_id: "s3" },
    { server_id: "s4" }
  ]);

  let unchanged = 0;
  let movedToNew = 0;
  let erroneouslyMovedBetweenOld = 0;

  for (const ip of testIps) {
    const newServer = strategy.selectNextServer(pool4, { clientIp: ip }).server_id;
    const oldServer = initialMapping.get(ip);

    if (newServer === oldServer) {
      unchanged++;
    } else if (newServer === "s4") {
      movedToNew++;
    } else {
      erroneouslyMovedBetweenOld++;
    }
  }

  // Consistent hashing property:
  // With 4 servers, roughly ~25% of keys should move to s4, ~75% remain unchanged.
  // CRITICAL: 0 keys should move from s1->s2 or s2->s3!
  assert.strictEqual(
    erroneouslyMovedBetweenOld,
    0,
    "No keys should reshuffle between existing servers (minimal disruption property)"
  );
  assert.ok(
    movedToNew > 150 && movedToNew < 350,
    `Moved to new server (${movedToNew}/1000) should be roughly 25% (±10%)`
  );
});

// 9. Unhealthy & Disabled Server Exclusion
test("Exclusion: Unhealthy and disabled servers are excluded across all algorithms", () => {
  const pool = new MockServerPool([
    { server_id: "s1", healthy: true, enabled: true },
    { server_id: "s2", healthy: false, enabled: true }, // UNHEALTHY
    { server_id: "s3", healthy: true, enabled: false }   // DISABLED
  ]);

  const strategies = [
    new RoundRobinStrategy(),
    new WeightedRoundRobinStrategy(),
    new RandomStrategy(),
    new WeightedRandomStrategy(),
    new LeastConnectionsStrategy(),
    new WeightedLeastConnectionsStrategy(),
    new IpHashStrategy(),
    new ConsistentHashStrategy()
  ];

  for (const strat of strategies) {
    for (let i = 0; i < 10; i++) {
      const selected = strat.selectNextServer(pool, { clientIp: `192.168.0.${i}` });
      assert.strictEqual(
        selected.server_id,
        "s1",
        `${strat.name} must only select eligible server s1`
      );
    }
  }
});

// 10. Strategy Manager Runtime Switching & Validation
test("Strategy Manager: Runtime switching, listing, and unsupported validation", () => {
  const manager = new StrategyManager();

  // Initial active algorithm is round-robin
  assert.strictEqual(manager.getActiveAlgorithmId(), "round-robin");

  // Supported algorithms count is 8
  const supported = manager.getSupportedAlgorithms();
  assert.strictEqual(supported.length, 8);

  const expectedIds = [
    "round-robin",
    "weighted-round-robin",
    "random",
    "weighted-random",
    "least-connections",
    "weighted-least-connections",
    "ip-hash",
    "consistent-hashing"
  ];
  assert.deepStrictEqual(
    supported.map((s) => s.id),
    expectedIds
  );

  // Switch to least-connections
  const newStrategy = manager.setAlgorithm("least-connections");
  assert.strictEqual(manager.getActiveAlgorithmId(), "least-connections");
  assert.strictEqual(newStrategy.id, "least-connections");

  // Reject unsupported algorithm
  assert.throws(
    () => manager.setAlgorithm("quantum-hash"),
    /Unsupported algorithm/,
    "Should reject unsupported algorithm with descriptive error"
  );

  // Active algorithm remains unchanged after failed switch
  assert.strictEqual(manager.getActiveAlgorithmId(), "least-connections");
});

console.log("\n=======================================================");
const failed = results.filter((r) => !r.passed);
if (failed.length === 0) {
  console.log(` ALL ${results.length} STRATEGY UNIT TESTS PASSED!`);
} else {
  console.error(` ${failed.length} OF ${results.length} TESTS FAILED!`);
  process.exit(1);
}
console.log("=======================================================\n");
