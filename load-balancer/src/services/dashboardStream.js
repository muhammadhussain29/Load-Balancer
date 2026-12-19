import { config } from "../config/servers.js";
import { serverPool } from "../core/serverPool.js";
import { streamRegistry } from "../proxy/streamRegistry.js";
import { controlPlane } from "./controlPlane.js";
import { eventBus } from "./eventBus.js";
import { loadTestEngine } from "./loadTestEngine.js";
import { metricsService } from "./metricsService.js";
import { rateLimiter } from "./rateLimiter.js";
import { redisClient } from "./redisClient.js";

const HEARTBEAT_MS = 15000;

/** Everything the dashboard renders, one entry per topic. */
export function collectTopics() {
  return {
    overview: {
      ...metricsService.getOverview(serverPool),
      instance_id: config.instanceId,
      redis: redisClient.status(),
      rate_limit: rateLimiter.getSettings(),
      streams: streamRegistry.getStats(),
      persistence: controlPlane.status()
    },
    servers: metricsService.getServerStats(serverPool),
    metrics: metricsService.getMetrics(serverPool),
    requests: metricsService.getRecentRequests({ page: 1, limit: 25 }),
    events: eventBus.list({ limit: 100 }),
    cluster: {
      instance_id: config.instanceId,
      redis: redisClient.status(),
      shared_state: redisClient.available,
      rate_limit_backend: redisClient.available ? "redis" : "memory",
      persistence: controlPlane.status(),
      uptime_seconds: Math.round(process.uptime())
    },
    rate_limit: rateLimiter.getStatus(),
    load_test: loadTestEngine.getActiveTestSnapshot()
  };
}

/** Fields that change on every read without any real change (kept out of change detection). */
function fingerprint(topic, value) {
  if (topic === "overview" || topic === "cluster") {
    const { uptime, uptime_seconds, timestamp, ...rest } = value || {};
    return JSON.stringify(rest);
  }
  return JSON.stringify(value);
}

/**
 * Server-Sent Events feed for the dashboard: GET /api/dashboard/stream.
 *
 * A new client first receives every topic (also after a reconnect, so it never shows
 * stale data). Afterwards topics are sampled once per interval and a topic is pushed
 * only when its content changed, so an idle cluster produces nothing but heartbeats.
 * Sampling is shared by all connected clients and stops when the last one leaves.
 * Cluster-wide changes (events, configuration changes from other replicas) arrive here
 * through the Redis event bus and show up in the next sample.
 */
class DashboardStream {
  constructor() {
    this.clients = new Set();
    this.last = new Map();
    this.timer = null;
  }

  handle(req, res) {
    req.socket.setTimeout(0);
    req.socket.setNoDelay(true);
    res.status(200).set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no"
    });
    res.flushHeaders();

    const client = {
      res,
      send: (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    };
    // Tell EventSource to retry quickly after a dropped connection
    res.write("retry: 2000\n\n");
    for (const [topic, value] of Object.entries(collectTopics())) client.send(topic, value);

    this.clients.add(client);
    const heartbeat = setInterval(() => res.write(`: ping ${Date.now()}\n\n`), HEARTBEAT_MS);
    const unregister = streamRegistry.register("dashboard", "dashboard", () => res.end());
    const cleanup = () => {
      clearInterval(heartbeat);
      unregister();
      this.clients.delete(client);
      if (this.clients.size === 0) this.stop();
    };
    res.on("close", cleanup);
    this.start();
  }

  start() {
    if (this.timer) return;
    // Baseline so the first tick only sends what changed after clients got their snapshot
    for (const [topic, value] of Object.entries(collectTopics())) this.last.set(topic, fingerprint(topic, value));
    this.timer = setInterval(() => this.tick(), config.dashboardStream.intervalMs);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.last.clear();
  }

  tick() {
    let topics;
    try {
      topics = collectTopics();
    } catch (err) {
      console.error(`[DashboardStream] sampling failed: ${err.message}`);
      return;
    }
    for (const [topic, value] of Object.entries(topics)) {
      const print = fingerprint(topic, value);
      if (this.last.get(topic) === print) continue;
      this.last.set(topic, print);
      for (const client of this.clients) client.send(topic, value);
    }
  }
}

export const dashboardStream = new DashboardStream();
