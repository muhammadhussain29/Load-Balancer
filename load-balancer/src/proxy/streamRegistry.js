/**
 * Registry of long-lived proxied connections (SSE streams and WebSocket tunnels).
 *
 * They are deliberately *not* counted in a server's activeRequests: a stream can stay
 * open for hours, which would block drain-first removal and skew least-connections.
 * The registry provides live counts per server/kind and lets shutdown close them
 * immediately instead of waiting for the shutdown deadline.
 */
class StreamRegistry {
  constructor() {
    /** @type {Map<number, {kind: "sse"|"websocket", serverId: string, openedAt: number, close: () => void}>} */
    this.streams = new Map();
    this.nextId = 1;
    this.totals = { sse: 0, websocket: 0 };
  }

  /**
   * @param {"sse"|"websocket"|"dashboard"} kind
   * @param {string} serverId
   * @param {() => void} close forcefully terminates the connection
   * @returns {() => void} unregister callback (idempotent)
   */
  register(kind, serverId, close) {
    const id = this.nextId++;
    this.streams.set(id, { kind, serverId, openedAt: Date.now(), close });
    this.totals[kind] = (this.totals[kind] || 0) + 1;
    return () => this.streams.delete(id);
  }

  getStats() {
    const active = { sse: 0, websocket: 0 };
    const byServer = {};
    for (const s of this.streams.values()) {
      active[s.kind] = (active[s.kind] || 0) + 1;
      // The dashboard's own live feed is not a proxied stream to a backend
      if (s.kind === "dashboard") continue;
      byServer[s.serverId] ??= { sse: 0, websocket: 0 };
      byServer[s.serverId][s.kind] += 1;
    }
    return { active, total: { ...this.totals }, by_server: byServer };
  }

  /** Terminates every open stream (used during graceful shutdown). */
  closeAll() {
    const count = this.streams.size;
    for (const s of this.streams.values()) {
      try {
        s.close();
      } catch {
        /* ignore */
      }
    }
    this.streams.clear();
    return count;
  }
}

export const streamRegistry = new StreamRegistry();
export { StreamRegistry };
