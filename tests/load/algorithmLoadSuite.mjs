/**
 * Load suite against a running stack: every algorithm under load, then a run with one
 * backend failing 30% of requests, once with 500 (not retried; the breaker opens only after
 * 5 failures in a row, so how much it sheds varies between runs)
 * and once with 503 (retried on another backend for GETs).
 * Restores the original algorithm and clears simulations when done, even on error.
 *
 *   node tests/load/algorithmLoadSuite.mjs [requestsPerRun=2000] [concurrency=50]
 * Env: LB_ADMIN_URL (default http://127.0.0.1:9100/api/dashboard), ADMIN_API_KEY (read from .env if present)
 */
try { process.loadEnvFile(".env"); } catch { /* optional */ }
const A = process.env.LB_ADMIN_URL || "http://127.0.0.1:9100/api/dashboard";
const H = { "x-api-key": process.env.ADMIN_API_KEY, "x-admin-actor": "load-suite", "content-type": "application/json" };
const N = parseInt(process.argv[2] || "2000", 10);
const C = parseInt(process.argv[3] || "50", 10);
const api = async (method, path, body) => {
  const res = await fetch(`${A}${path}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${json.message || ""}`);
  return json.data;
};
const run = async () => {
  const { testId } = await api("POST", "/load-tests", { totalRequests: N, concurrency: C, targetPath: "/api/test" });
  for (;;) {
    await new Promise((r) => setTimeout(r, 500));
    const t = await api("GET", `/load-tests/${testId}`);
    if (!["running", "pending"].includes(t.status)) return t.metrics;
  }
};
const row = (name, m) => ({
  run: name, ok: `${m.successfulRequests}/${m.totalRequests}`, rps: m.requestsPerSecond,
  p50: m.p50LatencyMs, p95: m.p95LatencyMs, p99: m.p99LatencyMs,
  dist: Object.entries(m.backendDistribution).sort().map(([k, v]) => `${k}:${v}`).join(" ")
});

const catalogue = await api("GET", "/algorithm");
const original = catalogue.activeAlgorithm;
const ids = catalogue.supportedAlgorithms.map((a) => a.id);
const results = [];
let failed = false;
try {
  for (const id of ids) {
    await api("PUT", "/algorithm", { algorithm: id });
    results.push(row(id, await run()));
  }
  await api("PUT", "/algorithm", { algorithm: "round-robin" });
  // 500 is not retried (not known to be safe); the breaker opens after 5 consecutive failures, by chance at 30%.
  // 503 is retried on another backend for idempotent methods, within the retry budget.
  for (const status of [500, 503]) {
    await api("POST", "/servers/server-2/simulation", { state: "normal" });
    await api("POST", "/servers/server-2/simulation", { failure_rate: 30, failure_status: status });
    const m = await run();
    const budget = (await api("GET", "/overview")).retry_budget;
    results.push({ ...row(`round-robin, server-2 fails 30% with ${status}`, m), retriesInWindow: budget.window_retries, budgetDenied: budget.denied_total });
  }
} catch (err) {
  failed = true;
  console.error(err);
} finally {
  await api("POST", "/servers/server-2/simulation", { state: "normal" }).catch((e) => console.error("restore simulation:", e.message));
  if (original) await api("PUT", "/algorithm", { algorithm: original }).catch((e) => console.error("restore algorithm:", e.message));
}
console.table(results);
console.log(`algorithm restored to ${original}`);
process.exit(failed ? 1 : 0);
