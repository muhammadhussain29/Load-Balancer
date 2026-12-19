import { randomBytes } from "node:crypto";
import type { AuthUser } from "../middleware/auth.js";
import { busRedis } from "./bus.js";

/**
 * Single-use, short-lived stream tickets.
 *
 * A browser EventSource cannot send an Authorization header, so clients exchange
 * their access token for a ticket (POST /api/orders/stream-ticket) and open
 * /api/orders/stream?ticket=... . Tickets live 60 s, are consumed on first use
 * (GETDEL) and are stored in Redis, so they work across replicas. Because they are
 * single-use, a ticket leaked through an access log is worthless.
 */
const TTL_SECONDS = 60;
const PREFIX = "nexus:shop:stream-ticket:";
const memory = new Map<string, { user: AuthUser; expires: number }>();

export async function issueTicket(user: AuthUser): Promise<{ ticket: string; expiresIn: number }> {
  const ticket = randomBytes(24).toString("base64url");
  const redis = busRedis();
  if (redis) {
    await redis.set(PREFIX + ticket, JSON.stringify(user), "EX", TTL_SECONDS);
  } else {
    memory.set(ticket, { user, expires: Date.now() + TTL_SECONDS * 1000 });
  }
  return { ticket, expiresIn: TTL_SECONDS };
}

export async function redeemTicket(ticket: string): Promise<AuthUser | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(ticket)) return null;
  const redis = busRedis();
  if (redis) {
    const raw = await redis.getdel(PREFIX + ticket);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  }
  const entry = memory.get(ticket);
  memory.delete(ticket);
  return entry && entry.expires > Date.now() ? entry.user : null;
}
