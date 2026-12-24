/**
 * Proxy data-path tests against in-process mini backends:
 *  - B4: request bodies stream through intact; large bodies are never retried truncated
 *  - 413: declared and chunked bodies over the cap are rejected
 *  - B6: 502/503 retried on another backend for idempotent methods only
 *  - SSE: unbuffered, survives idle gaps longer than the proxy timeout
 *  - Backend dying mid-response closes the client connection instead of hanging
 *  - WebSocket upgrade tunnelling, routing headers and internal-path protection
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`[✓ PASS] ${name}`);
  } catch (err) {
    results.push({ name, ok: false });
    console.log(`[✗ FAIL] ${name}\n   ${err.stack || err.message}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

// ---------------------------------------------------------------- mini backends
function createBackend(id) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const bodyBuf = Buffer.concat(chunks);
      const json = (status, data) => {
        res.writeHead(status, { "content-type": "application/json", "x-served-by": id });
        res.end(JSON.stringify(data));
      };
      switch (url.pathname) {
        case "/health":
          return json(200, { status: "ok" });
        case "/echo":
          return json(200, { id, bytes: bodyBuf.length, sha: sha(bodyBuf) });
        case "/flaky":
          // server-1 is "overloaded"; server-2 is fine
          return id === "server-1" ? json(Number(url.searchParams.get("status") || 503), { id }) : json(200, { id });
        case "/reset-after-body":
          // server-1 accepts the whole body, then drops the connection without answering
          if (id === "server-1") return req.socket.destroy();
          return json(200, { id, bytes: bodyBuf.length, sha: sha(bodyBuf) });
        case "/sse": {
          res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
          res.write(`event: tick\ndata: {"n":1,"id":"${id}"}\n\n`);
          // idle for longer than the LB's proxy timeout, then a second event and close
          setTimeout(() => {
            res.write(`event: tick\ndata: {"n":2}\n\n`);
            res.end();
          }, 1500);
          return;
        }
        case "/die-midway":
          res.writeHead(200, { "content-type": "text/plain", "content-length": "1000" });
          res.write("partial-");
          setTimeout(() => res.socket.destroy(), 100);
          return;
        default:
          return json(404, { error: "not found" });
      }
    });
  });

  // Minimal WebSocket handshake + echo of the first frame payload (text, unmasked reply)
  server.on("upgrade", (req, socket) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/ws-reject") {
      socket.end("HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n");
      return;
    }
    const accept = crypto
      .createHash("sha1")
      .update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
      .digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\nx-served-by: ${id}\r\n\r\n`
    );
    socket.on("data", (frame) => {
      // decode a single small masked client frame
      const len = frame[1] & 0x7f;
      const mask = frame.subarray(2, 6);
      const payload = Buffer.from(frame.subarray(6, 6 + len).map((b, i) => b ^ mask[i % 4]));
      const reply = Buffer.from(`${id}:${payload.toString()}`);
      socket.write(Buffer.concat([Buffer.from([0x81, reply.length]), reply]));
    });
  });
  return server;
}

const listen = (server) =>
  new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

const b1 = createBackend("server-1");
const b2 = createBackend("server-2");
const p1 = await listen(b1);
const p2 = await listen(b2);
const deadServer = http.createServer();
const deadPort = await listen(deadServer);
await new Promise((r) => deadServer.close(r));

Object.assign(process.env, {
  BACKEND_SERVERS: `server-1:127.0.0.1:${p1},server-2:127.0.0.1:${p2}`,
  ALLOWED_BACKEND_HOSTS: "127.0.0.1,localhost",
  ADMIN_API_KEY: "test-admin-key",
  PROXY_TIMEOUT_MS: "800",
  PROXY_MAX_BODY_BYTES: String(5 * 1024 * 1024),
  PROXY_REPLAY_BUFFER_BYTES: String(256 * 1024),
  RATE_LIMIT_ENABLED: "false",
  REDIS_URL: "",
  CB_FAILURE_THRESHOLD: "1000"
});

const { createApp } = await import("../load-balancer/src/app.js");
const { serverPool } = await import("../load-balancer/src/core/serverPool.js");
const { attachUpgradeHandler } = await import("../load-balancer/src/proxy/upgradeHandler.js");
const { streamRegistry } = await import("../load-balancer/src/proxy/streamRegistry.js");
const { metricsService } = await import("../load-balancer/src/services/metricsService.js");
const { proxyAgent, streamAgent } = await import("../load-balancer/src/proxy/proxyHandler.js");
const lb = http.createServer(createApp());
attachUpgradeHandler(lb);
const lbPort = await listen(lb);
const LB = `http://127.0.0.1:${lbPort}`;

// ---------------------------------------------------------------- client helpers
function request(path, { method = "GET", body, headers = {}, timeoutMs = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${LB}${path}`, { method, headers, agent: false }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString();
        let data = raw;
        try {
          data = JSON.parse(raw);
        } catch {
          /* not json */
        }
        resolve({ status: res.statusCode, headers: res.headers, data });
      });
      res.on("error", reject);
      res.on("aborted", () => reject(Object.assign(new Error("response aborted"), { code: "ABORTED" })));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error("client timeout")));
    req.on("error", reject);
    if (body) req.end(body);
    else req.end();
  });
}

// ---------------------------------------------------------------- tests
await test("B4: a 3 MB body streams through intact (beyond the replay buffer)", async () => {
  const payload = crypto.randomBytes(3 * 1024 * 1024);
  const res = await request("/echo", { method: "POST", body: payload, headers: { "content-type": "application/octet-stream" } });
  assert.equal(res.status, 200);
  assert.equal(res.data.bytes, payload.length);
  assert.equal(res.data.sha, sha(payload));
});

await test("B4: connection-refused retry replays a buffered body in full", async () => {
  serverPool.addServer({ server_id: "server-dead", host: "127.0.0.1", port: deadPort });
  try {
    const payload = crypto.randomBytes(100 * 1024);
    for (let i = 0; i < 6; i++) {
      const res = await request("/echo", { method: "POST", body: payload });
      assert.equal(res.status, 200, `attempt ${i}`);
      assert.equal(res.data.sha, sha(payload));
    }
  } finally {
    serverPool.removeServer("server-dead", { force: true });
  }
});

await test("B4: a small idempotent body is retried after a mid-request reset", async () => {
  const payload = crypto.randomBytes(64 * 1024);
  const statuses = [];
  for (let i = 0; i < 4; i++) {
    const res = await request("/reset-after-body", { method: "PUT", body: payload });
    statuses.push(res.status);
    assert.equal(res.data.sha, sha(payload));
  }
  assert.ok(statuses.every((s) => s === 200), statuses.join(","));
});

await test("B4: an oversized body (no longer replayable) is not retried truncated", async () => {
  const payload = crypto.randomBytes(1024 * 1024); // > 256 KB replay buffer
  const statuses = [];
  for (let i = 0; i < 4; i++) {
    const res = await request("/reset-after-body", { method: "PUT", body: payload });
    statuses.push(res.status);
    if (res.status === 200) assert.equal(res.data.sha, sha(payload));
  }
  assert.ok(statuses.includes(502), `expected a 502 from server-1, got ${statuses}`);
  assert.ok(statuses.includes(200), `expected 200 from server-2, got ${statuses}`);
});

await test("413: declared Content-Length over the cap is rejected before proxying", async () => {
  const res = await new Promise((resolve, reject) => {
    const req = http.request(`${LB}/echo`, {
      method: "POST",
      agent: false,
      headers: { "content-length": String(6 * 1024 * 1024) }
    }, (r) => {
      r.resume();
      r.on("end", () => resolve(r));
    });
    req.on("error", reject);
    req.write("x"); // never send the rest
  });
  assert.equal(res.statusCode, 413);
});

await test("413: a chunked body that grows over the cap is cut off", async () => {
  // The LB answers 413 and closes the connection while the client is still uploading.
  // Depending on timing the client reads the 413 or only sees the connection reset.
  const outcome = await new Promise((resolve) => {
    let settled = false;
    const done = (v) => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    const req = http.request(`${LB}/echo-chunked-limit`, { method: "POST", agent: false }, (r) => {
      r.resume();
      done(r.statusCode);
    });
    req.on("error", () => done("reset"));
    req.on("close", () => done("reset"));
    const chunk = Buffer.alloc(512 * 1024, 1);
    let sent = 0;
    const pump = () => {
      while (sent < 14 && !req.destroyed) {
        sent++;
        if (!req.write(chunk)) return req.once("drain", pump);
      }
      if (!req.destroyed) req.end();
    };
    pump();
  });
  const logged = metricsService.getRecentRequests({ page: 1, limit: 50 }).requests.find((r) => r.path === "/echo-chunked-limit");
  assert.equal(logged?.status_code, 413, `outcome ${outcome}`);
  assert.ok(outcome === 413 || outcome === "reset", `outcome ${outcome}`);
});

await test("B6: GET answered 503 is retried on another backend", async () => {
  for (let i = 0; i < 4; i++) {
    const res = await request("/flaky?status=503");
    assert.equal(res.status, 200);
    assert.equal(res.headers["x-served-by"], "server-2");
  }
});

await test("B6: POST answered 503 is passed through, not retried", async () => {
  const served = [];
  for (let i = 0; i < 4; i++) {
    const res = await request("/flaky?status=503", { method: "POST", body: "{}" });
    served.push(res.status);
  }
  assert.ok(served.includes(503));
});

await test("B6: a non-configured status (500) is passed through", async () => {
  const statuses = [];
  for (let i = 0; i < 4; i++) statuses.push((await request("/flaky?status=500")).status);
  assert.ok(statuses.includes(500));
});

await test("SSE: first event is delivered immediately and the stream survives idle > proxy timeout", async () => {
  const started = Date.now();
  const events = await new Promise((resolve, reject) => {
    const seen = [];
    const req = http.get(`${LB}/sse`, { agent: false }, (res) => {
      assert.equal(res.headers["content-type"], "text/event-stream");
      assert.equal(res.headers["x-accel-buffering"], "no");
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        for (const line of chunk.split("\n")) {
          if (line.startsWith("data:")) seen.push({ at: Date.now() - started, data: JSON.parse(line.slice(5)) });
        }
      });
      res.on("end", () => resolve(seen));
    });
    req.on("error", reject);
  });
  assert.equal(events.length, 2);
  assert.ok(events[0].at < 500, `first event after ${events[0].at}ms (buffered?)`);
  assert.ok(events[1].at >= 1400, "second event after the idle gap");
});

await test("SSE: open streams are tracked per server and released on disconnect", async () => {
  const req = http.get(`${LB}/sse`, { agent: false });
  await new Promise((r) => req.once("response", r));
  await sleep(50);
  assert.equal(streamRegistry.getStats().active.sse, 1);
  req.destroy();
  await sleep(100);
  assert.equal(streamRegistry.getStats().active.sse, 0);
});

await test("SSE: event-stream requests use their own socket pool, not the keep-alive pool", async () => {
  const pooled = () => Object.values(proxyAgent.sockets).reduce((n, list) => n + list.length, 0);
  const streamed = () => Object.values(streamAgent.sockets).reduce((n, list) => n + list.length, 0);
  const before = pooled();
  const reqs = [];
  for (let i = 0; i < 3; i++) {
    const req = http.get(`${LB}/sse`, { agent: false, headers: { accept: "text/event-stream" } });
    await new Promise((r) => req.once("response", r));
    reqs.push(req);
  }
  await sleep(50);
  assert.equal(streamed(), 3, "streams held by the stream agent");
  assert.equal(pooled(), before, "keep-alive pool untouched");
  for (const req of reqs) req.destroy();
  await sleep(100);
  assert.equal(streamed(), 0);
});

await test("Backend dying mid-response closes the client connection (no hang)", async () => {
  const started = Date.now();
  let failed = false;
  try {
    await request("/die-midway", { timeoutMs: 3000 });
  } catch (err) {
    failed = err.message !== "client timeout";
  }
  assert.ok(failed, "client should see an aborted response, not a timeout");
  assert.ok(Date.now() - started < 2000);
});

// ---------------------------------------------------------------- WebSocket
function wsConnect(path, headers = {}) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString("base64");
    const req = http.request(`${LB}${path}`, {
      agent: false,
      headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13", ...headers }
    });
    req.on("upgrade", (res, socket) => resolve({ res, socket }));
    req.on("response", (res) => {
      res.resume();
      resolve({ res, socket: null });
    });
    req.on("error", reject);
    req.end();
  });
}

function sendText(socket, text) {
  const payload = Buffer.from(text);
  const mask = crypto.randomBytes(4);
  const masked = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
  socket.write(Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, masked]));
}

await test("WebSocket: upgrade is tunnelled both ways with routing headers", async () => {
  const { res, socket } = await wsConnect("/ws/echo");
  assert.equal(res.statusCode, 101);
  assert.ok(["server-1", "server-2"].includes(res.headers["x-served-by"]));
  assert.ok(res.headers["x-lb-instance"]);
  assert.equal(streamRegistry.getStats().active.websocket, 1);
  const reply = new Promise((resolve) => socket.once("data", (d) => resolve(d.subarray(2).toString())));
  sendText(socket, "hello");
  assert.equal(await reply, `${res.headers["x-served-by"]}:hello`);
  socket.destroy();
  await sleep(100);
  assert.equal(streamRegistry.getStats().active.websocket, 0);
});

await test("WebSocket: internal paths are blocked and backend rejections are relayed", async () => {
  const blocked = await wsConnect("/_simulation");
  assert.equal(blocked.res.statusCode, 403);
  const rejected = await wsConnect("/ws-reject");
  assert.equal(rejected.res.statusCode, 403);
});

await test("WebSocket: no eligible backend yields 503", async () => {
  serverPool.disableServer("server-1");
  serverPool.disableServer("server-2");
  try {
    const { res } = await wsConnect("/ws/echo");
    assert.equal(res.statusCode, 503);
  } finally {
    serverPool.enableServer("server-1");
    serverPool.enableServer("server-2");
  }
});

// ---------------------------------------------------------------- teardown
lb.closeAllConnections?.();
lb.close();
b1.closeAllConnections?.();
b2.closeAllConnections?.();
b1.close();
b2.close();

const failed = results.filter((r) => !r.ok).length;
console.log("\n====================================================");
if (failed === 0) console.log(` ALL ${results.length} PROXY STREAMING UNIT TESTS PASSED!`);
else {
  console.log(` ${failed} PROXY STREAMING TEST(S) FAILED`);
  process.exitCode = 1;
}
console.log("====================================================");
setTimeout(() => process.exit(), 200).unref();
