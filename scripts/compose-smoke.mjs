#!/usr/bin/env node
/**
 * Smoke test for the docker compose stack.
 *   1. All services answer (LB proxy, management API, dashboard BFF)
 *   2. Round-robin spreads traffic across all three backends
 *   3. Stopping backend-2 removes it from rotation; starting it restores it
 *
 * Usage: docker compose up -d --build && node scripts/compose-smoke.mjs
 */
import { execSync } from "node:child_process";

const LB = process.env.LB_URL || "http://localhost:9000";
const UI = process.env.UI_URL || "http://localhost:3000";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;

function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures++;
}

async function servedBy(n) {
  const ids = [];
  for (let i = 0; i < n; i++) {
    const res = await fetch(`${LB}/api/test`);
    ids.push(res.headers.get("x-served-by"));
  }
  return ids;
}

async function serverHealthy(id) {
  const res = await fetch(`${LB}/api/dashboard/servers`);
  const body = await res.json();
  return body.data.find((s) => s.server_id === id)?.healthy;
}

async function waitFor(fn, expected, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await fn().catch(() => undefined)) === expected) return true;
    await sleep(500);
  }
  return false;
}

const compose = (args) => execSync(`docker compose ${args}`, { stdio: "ignore" });

try {
  const overview = await fetch(`${LB}/api/dashboard/overview`);
  check("load balancer management API responds", overview.ok);

  const ui = await fetch(`${UI}/api/dashboard/overview`);
  check("dashboard BFF proxies to load balancer", ui.ok);

  const ids = await servedBy(6);
  const unique = new Set(ids);
  check("traffic reaches all 3 backends", unique.size === 3, ids.join(" → "));

  compose("stop backend-2");
  const wentDown = await waitFor(() => serverHealthy("server-2"), false);
  check("stopped backend is marked unhealthy", wentDown);
  const duringOutage = await servedBy(6);
  check(
    "no traffic routed to stopped backend",
    !duringOutage.includes("server-2"),
    duringOutage.join(" → ")
  );

  compose("start backend-2");
  const cameBack = await waitFor(() => serverHealthy("server-2"), true, 40000);
  check("restarted backend recovers automatically", cameBack);
} catch (err) {
  check("smoke test execution", false, err.message);
  try {
    compose("start backend-2");
  } catch {
    /* best effort */
  }
}

console.log(failures === 0 ? "\nSMOKE TEST PASSED" : `\nSMOKE TEST FAILED (${failures})`);
process.exit(failures === 0 ? 0 : 1);
