import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import { databaseConfigured, db } from "../lib/prisma.js";
import { busRedis, publish, subscribe } from "./bus.js";

/**
 * Simulated live price ticker.
 *
 * Exactly one replica produces ticks at a time: replicas compete for a short Redis
 * lease (SET NX PX) and the holder renews it every tick. Ticks are published on the
 * bus, so clients on every replica see the same prices; if the leader dies, another
 * replica takes over within a few intervals and continues from the shared state.
 * Without Redis each replica simply runs its own ticker.
 */
export interface Quote {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePct: number;
}

export interface Tick {
  type: "tick";
  seq: number;
  at: string;
  source: string;
  quotes: Quote[];
}

const LEASE_KEY = "nexus:shop:ticker:leader";
/** Lease owner token: unique per process, even if two processes share a SERVER_ID. */
const LEASE_OWNER = `${env.SERVER_ID}:${process.pid}:${Math.random().toString(36).slice(2, 10)}`;
const STATE_KEY = "nexus:shop:ticker:state";
const FALLBACK_SYMBOLS: Array<[string, string, number]> = [
  ["NX-HEADPHONES", "Studio Headphones", 199.99],
  ["NX-KEYBOARD", "Mechanical Keyboard", 129.5],
  ["NX-MONITOR", "27\" 4K Monitor", 389],
  ["NX-CHAIR", "Ergonomic Chair", 279],
  ["NX-LAMP", "Desk Lamp", 39.9],
  ["NX-BACKPACK", "Travel Backpack", 89],
];

let quotes: Quote[] = [];
let seq = 0;
let latest: Tick | null = null;
let timer: NodeJS.Timeout | null = null;
let unsubscribeLatest: (() => void) | null = null;
let leader = false;

/** Last tick seen by this replica (snapshot for newly connected clients). */
export function latestTick(): Tick | null {
  return latest;
}

export function isTickerLeader(): boolean {
  return leader;
}

async function loadSymbols(): Promise<Quote[]> {
  if (databaseConfigured) {
    try {
      const products = await db().product.findMany({
        where: { isActive: true },
        orderBy: [{ ratingCount: "desc" }, { name: "asc" }],
        take: 6,
        select: { sku: true, name: true, priceCents: true },
      });
      if (products.length > 0) {
        return products.map((p) => ({ symbol: p.sku, name: p.name, price: p.priceCents / 100, change: 0, changePct: 0 }));
      }
    } catch {
      /* fall through to built-in symbols */
    }
  }
  return FALLBACK_SYMBOLS.map(([symbol, name, price]) => ({ symbol, name, price, change: 0, changePct: 0 }));
}

/** Acquires or renews the producer lease. Without Redis every replica produces. */
async function holdLease(ttlMs: number): Promise<boolean> {
  const redis = busRedis();
  if (!redis) return true;
  try {
    const acquired = await redis.set(LEASE_KEY, LEASE_OWNER, "PX", ttlMs, "NX");
    if (acquired === "OK") return true;
    // Renew atomically only if we still own it
    const renewed = await redis.eval(
      "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) else return 0 end",
      1,
      LEASE_KEY,
      LEASE_OWNER,
      String(ttlMs),
    );
    return Number(renewed) === 1;
  } catch {
    return false;
  }
}

function step(): Quote[] {
  return quotes.map((q) => {
    // Small random walk with mean reversion towards the starting price band
    const drift = (Math.random() - 0.5) * 0.01;
    const price = Math.max(0.5, Math.round(q.price * (1 + drift) * 100) / 100);
    const change = Math.round((price - q.price) * 100) / 100;
    return { ...q, price, change, changePct: Math.round((change / q.price) * 10000) / 100 };
  });
}

async function tickOnce(intervalMs: number) {
  const wasLeader = leader;
  leader = await holdLease(intervalMs * 3);
  if (!leader) return;

  if (!wasLeader || quotes.length === 0) {
    // New leader: continue from shared state if another replica produced before
    const redis = busRedis();
    const saved = redis ? await redis.get(STATE_KEY).catch(() => null) : null;
    if (saved) {
      const state = JSON.parse(saved) as { seq: number; quotes: Quote[] };
      quotes = state.quotes;
      seq = state.seq;
    } else if (quotes.length === 0) {
      quotes = await loadSymbols();
    }
    logger.info({ seq }, "ticker leadership acquired");
  }

  quotes = step();
  seq += 1;
  const tick: Tick = { type: "tick", seq, at: new Date().toISOString(), source: env.SERVER_ID, quotes };
  busRedis()?.set(STATE_KEY, JSON.stringify({ seq, quotes }), "EX", 3600).catch(() => undefined);
  publish("ticker", tick);
}

/** Subscribes to ticks from the bus; returns an unsubscribe function. */
export function onTick(handler: (tick: Tick) => void): () => void {
  return subscribe<Tick>("ticker", handler);
}

export function startTicker(intervalMs = env.TICKER_INTERVAL_MS): void {
  if (timer) return;
  unsubscribeLatest = onTick((tick) => {
    latest = tick;
  });
  timer = setInterval(() => {
    tickOnce(intervalMs).catch((err) => logger.warn({ err: err.message }, "ticker tick failed"));
  }, intervalMs);
  timer.unref();
}

export function stopTicker(): void {
  if (timer) clearInterval(timer);
  timer = null;
  unsubscribeLatest?.();
  unsubscribeLatest = null;
  leader = false;
  quotes = [];
}
