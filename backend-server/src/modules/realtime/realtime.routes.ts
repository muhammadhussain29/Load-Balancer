import { Router, type NextFunction, type Request, type Response } from "express";
import { env } from "../../config/env.js";
import { unauthorized } from "../../lib/http.js";
import { sendOk } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { busDistributed } from "../../realtime/bus.js";
import { onOrderEvent } from "../../realtime/orderEvents.js";
import { openSse } from "../../realtime/sse.js";
import { isTickerLeader, latestTick, onTick } from "../../realtime/ticker.js";
import { issueTicket, redeemTicket } from "../../realtime/tickets.js";
import { realtimeStats } from "../../realtime/websocket.js";

export const realtimeRouter = Router();

/** Public SSE version of the WebSocket ticker. */
realtimeRouter.get("/api/ticker/stream", (req, res) => {
  const stream = openSse(req, res);
  stream.send("welcome", { server_id: env.SERVER_ID, snapshot: latestTick() });
  const unsubscribe = onTick((tick) => stream.send("tick", tick, tick.seq));
  stream.onClose(unsubscribe);
});

/** Realtime subsystem status (connected clients on this replica, bus mode). */
realtimeRouter.get("/api/realtime/status", (_req, res) => {
  sendOk(res, {
    server_id: env.SERVER_ID,
    bus: busDistributed() ? "redis" : "local",
    ticker_leader: isTickerLeader(),
    last_tick: latestTick()?.seq ?? null,
    ...realtimeStats,
  });
});

/** Exchanges an access token for a single-use EventSource ticket. */
realtimeRouter.post("/api/orders/stream-ticket", requireAuth, async (req, res) => {
  const { ticket, expiresIn } = await issueTicket(req.user!);
  sendOk(res, { ticket, expiresIn, url: `/api/orders/stream?ticket=${ticket}` }, undefined, 201);
});

/** Authenticates with a Bearer token, or with a single-use ?ticket= for EventSource. */
async function streamAuth(req: Request, res: Response, next: NextFunction) {
  const ticket = typeof req.query.ticket === "string" ? req.query.ticket : null;
  if (!ticket) return requireAuth(req, res, next);
  const user = await redeemTicket(ticket);
  if (!user) return next(unauthorized("Invalid or expired stream ticket"));
  req.user = user;
  next();
}

/**
 * SSE feed of order events. Admins receive every order; customers only their own.
 * Events come through the bus, so changes made on any replica are delivered.
 */
realtimeRouter.get("/api/orders/stream", streamAuth, (req, res) => {
  const user = req.user!;
  const stream = openSse(req, res);
  stream.send("welcome", { server_id: env.SERVER_ID, scope: user.role === "ADMIN" ? "all" : "own" });
  const unsubscribe = onOrderEvent((event) => {
    if (user.role === "ADMIN" || event.userId === user.id) stream.send(event.type, event);
  });
  stream.onClose(unsubscribe);
});
