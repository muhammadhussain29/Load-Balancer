import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app, api, createCatalogue, createUser, resetDatabase } from "./helpers.js";
import { attachRealtime } from "../src/realtime/websocket.js";
import { startTicker, stopTicker } from "../src/realtime/ticker.js";
import { closeAllSse } from "../src/realtime/sse.js";

let server: http.Server;
let closeRealtime: () => Promise<void>;
let base: string;
let catalogue: Awaited<ReturnType<typeof createCatalogue>>;

beforeAll(async () => {
  await resetDatabase();
  catalogue = await createCatalogue();
  server = http.createServer(app);
  closeRealtime = attachRealtime(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  startTicker(100);
});

afterAll(async () => {
  stopTicker();
  closeAllSse();
  await closeRealtime();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

/** Collects JSON messages from a WebSocket until `until` returns true. */
function wsMessages(ws: WebSocket, until: (msgs: any[]) => boolean, timeoutMs = 5000): Promise<any[]> {
  return new Promise((resolve, reject) => {
    const msgs: any[] = [];
    const timer = setTimeout(() => reject(new Error(`timeout; got ${JSON.stringify(msgs).slice(0, 300)}`)), timeoutMs);
    ws.addEventListener("message", (e) => {
      msgs.push(JSON.parse(String(e.data)));
      if (until(msgs)) {
        clearTimeout(timer);
        resolve(msgs);
      }
    });
    ws.addEventListener("error", () => reject(new Error("websocket error")));
  });
}

/** Opens an SSE stream and resolves with parsed events once `until` is satisfied. */
function sseEvents(
  path: string,
  until: (events: { event: string; data: any }[]) => boolean,
  headers: Record<string, string> = {},
  onOpen?: () => void,
  timeoutMs = 6000,
): Promise<{ status: number; events: { event: string; data: any }[] }> {
  return new Promise((resolve, reject) => {
    const events: { event: string; data: any }[] = [];
    const req = http.get(`http://${base}${path}`, { headers }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return resolve({ status: res.statusCode ?? 0, events });
      }
      let buffer = "";
      res.setEncoding("utf8");
      onOpen?.();
      res.on("data", (chunk: string) => {
        buffer += chunk;
        let idx;
        while ((idx = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (event && data) events.push({ event, data: JSON.parse(data) });
        }
        if (until(events)) {
          clearTimeout(timer);
          req.destroy();
          resolve({ status: 200, events });
        }
      });
    });
    const timer = setTimeout(() => {
      req.destroy();
      reject(new Error(`SSE timeout; got ${JSON.stringify(events).slice(0, 300)}`));
    }, timeoutMs);
    req.on("error", (err) => (err.message.includes("socket hang up") ? null : reject(err)));
  });
}

describe("WebSocket ticker /ws/ticker", () => {
  it("greets with the serving replica, streams ticks and answers pings", async () => {
    const ws = new WebSocket(`ws://${base}/ws/ticker`);
    const msgs = await wsMessages(ws, (m) => m.some((x) => x.type === "tick"));
    expect(msgs[0]).toMatchObject({ type: "welcome", server_id: "test-server" });
    const tick = msgs.find((m) => m.type === "tick");
    expect(tick.quotes.length).toBeGreaterThan(0);
    expect(tick.quotes[0]).toHaveProperty("price");

    const pong = wsMessages(ws, (m) => m.some((x) => x.type === "pong"));
    ws.send(JSON.stringify({ type: "ping" }));
    expect((await pong).find((m) => m.type === "pong").server_id).toBe("test-server");
    ws.close();
  });

  it("filters ticks by subscribed symbols", async () => {
    const ws = new WebSocket(`ws://${base}/ws/ticker`);
    const first = await wsMessages(ws, (m) => m.some((x) => x.type === "tick"));
    const symbol = first.find((m) => m.type === "tick").quotes[0].symbol;
    const filtered = wsMessages(ws, (m) => m.filter((x) => x.type === "tick").length >= 2);
    ws.send(JSON.stringify({ type: "subscribe", symbols: [symbol] }));
    const ticks = (await filtered).filter((m) => m.type === "tick").slice(1);
    expect(ticks.every((t) => t.quotes.length === 1 && t.quotes[0].symbol === symbol)).toBe(true);
    ws.close();
  });

  it("uses real catalogue SKUs when the database is available", async () => {
    const ws = new WebSocket(`ws://${base}/ws/ticker`);
    const msgs = await wsMessages(ws, (m) => m.some((x) => x.type === "tick"));
    const skus = Object.values(catalogue.products).map((p) => p.sku);
    expect(msgs.find((m) => m.type === "tick").quotes.some((q: any) => skus.includes(q.symbol))).toBe(true);
    ws.close();
  });

  it("rejects upgrades on unknown paths", async () => {
    const ws = new WebSocket(`ws://${base}/ws/unknown`);
    const outcome = await new Promise((r) => {
      ws.addEventListener("error", () => r("error"));
      ws.addEventListener("open", () => r("open"));
    });
    expect(outcome).toBe("error");
  });
});

describe("SSE streams", () => {
  it("serves the ticker as Server-Sent Events", async () => {
    const { events } = await sseEvents("/api/ticker/stream", (e) => e.some((x) => x.event === "tick"));
    expect(events[0]).toMatchObject({ event: "welcome", data: { server_id: "test-server" } });
    expect(events.find((e) => e.event === "tick")!.data.quotes.length).toBeGreaterThan(0);
  });

  it("requires authentication for the order stream", async () => {
    expect((await sseEvents("/api/orders/stream", () => true)).status).toBe(401);
    expect((await sseEvents("/api/orders/stream?ticket=not-a-real-ticket-value-xx", () => true)).status).toBe(401);
  });

  it("delivers a customer's own order events via a single-use ticket", async () => {
    const alice = await createUser();
    const bob = await createUser();
    const ticketRes = await api().post("/api/orders/stream-ticket").set(alice.auth);
    expect(ticketRes.status).toBe(201);
    const { ticket, url } = ticketRes.body.data;

    const { events } = await sseEvents(url, (e) => e.some((x) => x.event === "order.created"), {}, () => {
      // Bob's order must not reach Alice; then Alice orders
      setTimeout(async () => {
        await api().post("/api/orders").set(bob.auth).send({ items: [{ productId: catalogue.products.cheap.id, quantity: 1 }] });
        await api().post("/api/orders").set(alice.auth).send({ items: [{ productId: catalogue.products.cheap.id, quantity: 2 }] });
      }, 100);
    });
    const created = events.filter((e) => e.event === "order.created");
    expect(created).toHaveLength(1);
    expect(created[0].data).toMatchObject({ userId: alice.user.id, status: "PENDING", itemCount: 2 });

    // Tickets are single-use
    expect((await sseEvents(`/api/orders/stream?ticket=${ticket}`, () => true)).status).toBe(401);
  });

  it("gives admins every order event, including status changes", async () => {
    const admin = await createUser("ADMIN");
    const carol = await createUser();
    const { events } = await sseEvents(
      "/api/orders/stream",
      (e) => e.some((x) => x.event === "order.status_changed"),
      { Authorization: `Bearer ${admin.token}` },
      () => {
        setTimeout(async () => {
          const order = await api().post("/api/orders").set(carol.auth).send({ items: [{ productId: catalogue.products.book.id, quantity: 1 }] });
          await api().patch(`/api/orders/${order.body.data.id}/status`).set(carol.auth).send({ status: "CANCELLED" });
        }, 100);
      },
    );
    expect(events[0]).toMatchObject({ event: "welcome", data: { scope: "all" } });
    const change = events.find((e) => e.event === "order.status_changed")!;
    expect(change.data).toMatchObject({ userId: carol.user.id, status: "CANCELLED", previousStatus: "PENDING" });
  });

  it("reports realtime status", async () => {
    const res = await api().get("/api/realtime/status");
    expect(res.body.data).toMatchObject({ server_id: "test-server", bus: "redis" });
    expect(res.body.data.websocketTotal).toBeGreaterThan(0);
  });
});
