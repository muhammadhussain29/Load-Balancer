/**
 * Unit tests for the token-bucket rate limiter and the cluster event bus.
 *
 * The in-memory path always runs. The Redis path (atomic Lua token bucket shared
 * by two limiter instances) runs when TEST_REDIS_URL / localhost:6380 is reachable,
 * e.g. after `docker compose up -d redis`; otherwise it is reported as skipped.
 */
import assert from "node:assert/strict";
import { RateLimiter } from "../load-balancer/src/services/rateLimiter.js";
import { EventBus } from "../load-balancer/src/services/eventBus.js";
import { redisClient } from "../load-balancer/src/services/redisClient.js";
import { RedisClient, channelNamespace } from "../load-balancer/src/services/redisClient.js";

const results = [];
async function test(name, fn) {
  try {
    const outcome = await fn();
    results.push({ name, ok: true, skipped: outcome === "skip" });
    console.log(`${outcome === "skip" ? "[- SKIP]" : "[✓ PASS]"} ${name}`);
  } catch (err) {
    results.push({ name, ok: false });
    console.log(`[✗ FAIL] ${name}\n   ${err.message}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await test("memory bucket allows the burst capacity, then rejects with retry-after", async () => {
  const rl = new RateLimiter({ enabled: true, capacity: 3, refillPerSecond: 1 });
  const outcomes = [];
  for (let i = 0; i < 5; i++) outcomes.push(await rl.consume("10.0.0.1"));
  assert.deepEqual(outcomes.map((o) => o.allowed), [true, true, true, false, false]);
  assert.equal(outcomes[3].source, "memory");
  assert.ok(outcomes[3].retryAfterMs > 0 && outcomes[3].retryAfterMs <= 1000);
  assert.equal(rl.getStatus().stats.rejected, 2);
});

await test("buckets are isolated per client and refill over time", async () => {
  const rl = new RateLimiter({ enabled: true, capacity: 2, refillPerSecond: 20 });
  await rl.consume("a");
  await rl.consume("a");
  assert.equal((await rl.consume("a")).allowed, false);
  assert.equal((await rl.consume("b")).allowed, true, "other client unaffected");
  await sleep(120); // 20/s → ~2 tokens
  assert.equal((await rl.consume("a")).allowed, true, "refilled");
});

await test("settings validation rejects bad values and keeps the old policy", async () => {
  const rl = new RateLimiter({ enabled: true, capacity: 10, refillPerSecond: 5 });
  assert.throws(() => rl.updateSettings({ capacity: 0 }));
  assert.throws(() => rl.updateSettings({ refillPerSecond: -1 }));
  assert.throws(() => rl.updateSettings({ capacity: 1.5 }));
  assert.equal(rl.getSettings().capacity, 10);
  rl.updateSettings({ capacity: 50, enabled: false });
  assert.deepEqual(rl.getSettings(), { enabled: false, capacity: 50, refillPerSecond: 5 });
});

await test("event bus keeps newest first, bounds size and filters by type prefix", async () => {
  const bus = new EventBus();
  for (let i = 0; i < 205; i++) bus.emit(i % 2 ? "server.health" : "circuit.state", `e${i}`);
  assert.equal(bus.list({ limit: 500 }).length, 200);
  assert.equal(bus.list({ limit: 1 })[0].message, "e204");
  assert.ok(bus.list({ type: "server" }).every((e) => e.type === "server.health"));
});

await test("pub/sub channels are namespaced by Redis database (no cross-environment leaks)", async () => {
  assert.equal(channelNamespace("redis://redis:6379/0"), "0");
  assert.equal(channelNamespace("redis://localhost:6380/2"), "2");
  assert.equal(channelNamespace("redis://localhost:6380"), "0");
  assert.equal(channelNamespace(null), "0");
});

// ---- Redis-backed path -------------------------------------------------------
const url = process.env.TEST_REDIS_URL || "redis://localhost:6380/2";
const probe = new RedisClient(url);
await probe.connect();
await sleep(300);
const redisUp = probe.available;

await test("redis: two limiter instances share one bucket (atomic Lua)", async () => {
  if (!redisUp) return "skip";
  redisClient.url = url;
  await redisClient.connect();
  await sleep(300);
  await redisClient.client.del("nexus:lb:rl:shared-client");
  const lb1 = new RateLimiter({ enabled: true, capacity: 6, refillPerSecond: 0.1 });
  const lb2 = new RateLimiter({ enabled: true, capacity: 6, refillPerSecond: 0.1 });
  const all = await Promise.all(
    Array.from({ length: 12 }, (_, i) => (i % 2 ? lb1 : lb2).consume("shared-client"))
  );
  assert.equal(all.filter((r) => r.allowed).length, 6, "exactly capacity across both replicas");
  assert.ok(all.every((r) => r.source === "redis"));
});

await test("redis: policy persists for replicas that start later", async () => {
  if (!redisUp) return "skip";
  const first = new RateLimiter({ enabled: true, capacity: 10, refillPerSecond: 5 });
  first.updateSettings({ capacity: 42, refillPerSecond: 7 });
  await sleep(100);
  const later = new RateLimiter({ enabled: true, capacity: 10, refillPerSecond: 5 });
  assert.equal(await later.loadSharedSettings(), true);
  assert.equal(later.getSettings().capacity, 42);
  assert.equal(later.getSettings().refillPerSecond, 7);
  await redisClient.client.del(later.settingsKey);
});

await test("redis unavailable: limiter falls back to memory", async () => {
  if (!redisUp) return "skip";
  await redisClient.disconnect();
  const rl = new RateLimiter({ enabled: true, capacity: 1, refillPerSecond: 1 });
  assert.equal((await rl.consume("x")).source, "memory");
});

await probe.disconnect();
await redisClient.disconnect();

const failed = results.filter((r) => !r.ok).length;
const skipped = results.filter((r) => r.skipped).length;
console.log("\n====================================================");
if (failed === 0) {
  console.log(` ALL ${results.length - skipped} RATE LIMIT & EVENT BUS UNIT TESTS PASSED!${skipped ? ` (${skipped} skipped: Redis not reachable)` : ""}`);
} else {
  console.log(` ${failed} RATE LIMIT TEST(S) FAILED`);
  process.exitCode = 1;
}
console.log("====================================================");
