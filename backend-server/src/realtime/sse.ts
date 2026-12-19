import type { Request, Response } from "express";
import { realtimeStats } from "./websocket.js";

const HEARTBEAT_MS = 15_000;
const openStreams = new Set<Response>();

/**
 * Starts a Server-Sent Events response. Sends a comment heartbeat so proxies and
 * clients can tell an idle stream from a dead one. Returns a typed sender.
 */
export function openSse(req: Request, res: Response) {
  res.status(200).set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  req.socket.setTimeout(0);
  req.socket.setNoDelay(true);
  res.write("retry: 3000\n\n");

  realtimeStats.sseClients += 1;
  realtimeStats.sseTotal += 1;
  openStreams.add(res);

  const heartbeat = setInterval(() => res.write(`: heartbeat ${Date.now()}\n\n`), HEARTBEAT_MS);
  heartbeat.unref();

  const closeHandlers: Array<() => void> = [];
  req.on("close", () => {
    clearInterval(heartbeat);
    openStreams.delete(res);
    realtimeStats.sseClients -= 1;
    for (const fn of closeHandlers) fn();
  });

  return {
    send(event: string, data: unknown, id?: string | number) {
      if (res.writableEnded) return;
      res.write(`${id !== undefined ? `id: ${id}\n` : ""}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    onClose(fn: () => void) {
      closeHandlers.push(fn);
    },
  };
}

/** Ends every open stream (graceful shutdown). */
export function closeAllSse(): void {
  for (const res of openStreams) res.end();
  openStreams.clear();
}
