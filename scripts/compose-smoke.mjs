#!/usr/bin/env node
/**
 * Smoke test for the docker compose stack.
 *   1. All services answer; the public port does not expose the management API, which
 *      needs credentials; dashboard sign-in works and the BFF requires a session
 *   2. Round-robin spreads traffic across all three backends
 *   3. Stopping backend-2 removes it from rotation; starting it restores it
 *   4. Failure simulation takes a backend out of rotation and recovers it
 *   5. Requests are persisted to the stored request log
 *
 * Reads ADMIN_API_KEY and DASHBOARD_ADMIN_PASSWORD from .env (never printed).
 *
 * Usage: docker compose up -d --build && node scripts/compose-smoke.mjs
 */
import { execSync } from "node:child_process";

import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");
const LB = process.env.LB_URL || "http://localhost:9000";
const ADMIN = process.env.ADMIN_URL || `http://127.0.0.1:${process.env.LB_ADMIN_PORT || 9100}`;
const UI = process.env.UI_URL || "http://localhost:3000";
const KEY = { "x-api-key": process.env.ADMIN_API_KEY ?? "" };
const admin = (path, init = {}) =>
  fetch(`${ADMIN}/api/dashboard${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...KEY, ...(init.headers || {}) }
  });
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
  const res = await admin("/servers");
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
  const overview = await admin("/overview");
  check("management API responds on the admin port", overview.ok);
  check("management API needs credentials", (await fetch(`${ADMIN}/api/dashboard/overview`)).status === 401);
  check("public port does not expose the management API", (await fetch(`${LB}/api/dashboard/overview`, { headers: KEY })).status === 404);

  check("dashboard BFF requires a session", (await fetch(`${UI}/api/dashboard/overview`)).status === 401);
  if (process.env.DASHBOARD_ADMIN_PASSWORD) {
    const login = await fetch(`${UI}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: UI },
      body: JSON.stringify({ username: process.env.DASHBOARD_ADMIN_USERNAME || "admin", password: process.env.DASHBOARD_ADMIN_PASSWORD })
    });
    const cookie = login.headers.get("set-cookie")?.split(";")[0];
    check("dashboard sign-in sets an HttpOnly session cookie", login.ok && /HttpOnly/i.test(login.headers.get("set-cookie") ?? ""));
    const ui = await fetch(`${UI}/api/dashboard/overview`, { headers: { cookie } });
    check("dashboard BFF proxies to the load balancer with the session", ui.ok);
    const crossSite = await fetch(`${UI}/api/dashboard/algorithm`, {
      method: "PUT",
      headers: { cookie, origin: "https://evil.example", "content-type": "application/json" },
      body: JSON.stringify({ algorithm: "random" })
    });
    check("cross-site mutation through the BFF is rejected", crossSite.status === 403);
  } else {
    check("DASHBOARD_ADMIN_PASSWORD set in .env for the sign-in check", false);
  }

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

  const simulate = (body) => admin("/servers/server-3/simulation", { method: "POST", body: JSON.stringify(body) });
  const failed = await simulate({ state: "failed" });
  check("failure simulation is accepted by the backend", failed.ok && (await failed.json()).data.backend_synced === true);
  check("simulated failure takes the backend out of rotation", await waitFor(() => serverHealthy("server-3"), false));
  await simulate({ state: "normal" });
  check("recovery returns it to rotation", await waitFor(() => serverHealthy("server-3"), true, 30000));

  await sleep(1500); // request log flushes every second
  const log = await (await admin("/request-log?limit=5")).json();
  check("proxied requests are stored in Postgres", log.data?.source === "database" && log.data.items.length > 0);
} catch (err) {
  check("smoke test execution", false, err.message);
  try {
    compose("start backend-2");
    await admin("/servers/server-3/simulation", { method: "POST", body: JSON.stringify({ state: "normal" }) });
  } catch {
    /* best effort */
  }
}

console.log(failures === 0 ? "\nSMOKE TEST PASSED" : `\nSMOKE TEST FAILED (${failures})`);
process.exit(failures === 0 ? 0 : 1);
