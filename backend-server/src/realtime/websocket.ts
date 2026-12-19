import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import { latestTick, onTick, type Tick } from "./ticker.js";

/**
 * WebSocket endpoint `/ws/ticker`.
 *
 * Protocol (JSON text frames):
 *  server → client: {type:"welcome", server_id, snapshot}, {type:"tick", ...}, {type:"pong", ...}
 *  client → server: {type:"ping"}, {type:"subscribe", symbols:[...]} (empty = all)
 * Dead connections are detected with protocol-level ping/pong every 30 s.
 */
const HEARTBEAT_MS = 30_000;

interface TickerClient extends WebSocket {
  isAlive?: boolean;
  symbols?: Set<string> | null;
}

export const realtimeStats = { websocketClients: 0, websocketTotal: 0, sseClients: 0, sseTotal: 0 };

function filterTick(tick: Tick, symbols: Set<string> | null | undefined): Tick {
  if (!symbols || symbols.size === 0) return tick;
  return { ...tick, quotes: tick.quotes.filter((q) => symbols.has(q.symbol)) };
}

function rejectUpgrade(socket: Duplex, status: number, message: string) {
  socket.end(`HTTP/1.1 ${status} ${message}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
}

/** Attaches the WebSocket endpoints to an HTTP server. Returns a close function. */
export function attachRealtime(server: Server): () => Promise<void> {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const pathname = new URL(req.url ?? "/", "http://local").pathname;
    if (pathname !== "/ws/ticker") return rejectUpgrade(socket, 404, "Not Found");
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  wss.on("connection", (ws: TickerClient, req: IncomingMessage) => {
    realtimeStats.websocketClients += 1;
    realtimeStats.websocketTotal += 1;
    ws.isAlive = true;
    ws.symbols = null;
    ws.on("pong", () => (ws.isAlive = true));

    const send = (payload: unknown) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
    };

    send({
      type: "welcome",
      server_id: env.SERVER_ID,
      request_id: req.headers["x-request-id"] ?? null,
      snapshot: latestTick(),
    });

    const unsubscribe = onTick((tick) => send(filterTick(tick, ws.symbols)));

    ws.on("message", (raw) => {
      let msg: { type?: string; symbols?: unknown };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return send({ type: "error", message: "Messages must be JSON" });
      }
      if (msg.type === "ping") return send({ type: "pong", server_id: env.SERVER_ID, at: new Date().toISOString() });
      if (msg.type === "subscribe") {
        const symbols = Array.isArray(msg.symbols) ? msg.symbols.filter((s) => typeof s === "string") : [];
        ws.symbols = new Set(symbols as string[]);
        return send({ type: "subscribed", symbols });
      }
      send({ type: "error", message: `Unknown message type '${msg.type}'` });
    });

    ws.on("close", () => {
      realtimeStats.websocketClients -= 1;
      unsubscribe();
    });
    ws.on("error", (err) => logger.debug({ err: err.message }, "websocket client error"));
  });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients as Set<TickerClient>) {
      if (client.isAlive === false) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      client.ping();
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  return async () => {
    clearInterval(heartbeat);
    for (const client of wss.clients) client.close(1001, "Server shutting down");
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  };
}
