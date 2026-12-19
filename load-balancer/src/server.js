import { createApp } from "./app.js";
import { config } from "./config/servers.js";
import { healthChecker } from "./services/healthChecker.js";
import { shutdownManager } from "./core/shutdownManager.js";
import { routeRuleEngine } from "./routing/routeRuleEngine.js";
import { redisClient } from "./services/redisClient.js";
import { eventBus } from "./services/eventBus.js";
import { attachUpgradeHandler } from "./proxy/upgradeHandler.js";
import { streamRegistry } from "./proxy/streamRegistry.js";
import { controlPlane } from "./services/controlPlane.js";
import { serverPool } from "./core/serverPool.js";
import { loadTestEngine } from "./services/loadTestEngine.js";

const app = createApp();

// Stored configuration must be in place before traffic or health checks start
try {
  await controlPlane.init();
} catch (err) {
  controlPlane.state = "unavailable";
  controlPlane.lastError = err.message;
  console.error(`[ControlPlane] initialisation failed (${err.message}); running with in-memory configuration.`);
}
serverPool.onAutoRemoved = (serverId) => controlPlane.removedBySystem(serverId);
controlPlane.onHealthProbe = (server) => healthChecker.checkServer(server).catch(() => {});
loadTestEngine.onTestFinished = (snapshot) => controlPlane.saveLoadTest(snapshot);

const server = app.listen(config.port, () => {
  console.log(`====================================================`);
  console.log(` HTTP Load Balancer Running`);
  console.log(` Address: http://localhost:${config.port}`);
  console.log(` Dashboard: http://localhost:${config.port}/api/dashboard/overview`);
  console.log(` Configured Backends:`);
  serverPool.getAllServers().forEach((s) => {
    console.log(`  - [${s.server_id}] http://${s.host}:${s.port}`);
  });
  console.log(`====================================================`);

  const announceStart = () =>
    eventBus.emit("instance.started", `Load balancer ${config.instanceId} started`, { port: config.port }, "success");

  // Start background health checking
  healthChecker.start();

  // Optional shared state: rate-limit buckets and the cluster event feed
  if (redisClient.configured) {
    redisClient
      .connect()
      .then(() => eventBus.start())
      // Catch up on configuration changes published before this replica subscribed
      .then(() => controlPlane.reconcile())
      .catch((err) => console.warn(`[Redis] initial connection failed: ${err.message}`))
      // Emitted after connecting so other replicas see this instance join
      .finally(() => announceStart());
  } else {
    console.log("[Redis] REDIS_URL not set — rate limiting and events are per-instance (in memory).");
    announceStart();
  }

  // Warn about backend groups whose members are not registered (they would silently fall back)
  const knownIds = new Set(serverPool.getAllServers().map((s) => s.server_id));
  for (const group of routeRuleEngine.getBackendGroups()) {
    const missing = group.serverIds.filter((id) => id !== "*" && !knownIds.has(id));
    if (missing.length > 0) {
      console.warn(
        `[Routing] Backend group '${group.name}' references unknown server ids: ${missing.join(", ")}`
      );
    }
  }
});

// WebSocket upgrades bypass Express; proxy them explicitly
attachUpgradeHandler(server);

// Configure sensible native connection timeouts
server.keepAliveTimeout = config.connection?.keepAliveTimeout || 65000;
server.headersTimeout = config.connection?.headersTimeout || 66000;
server.requestTimeout = config.connection?.requestTimeout || 30000;

// Track active client sockets for graceful shutdown
server.on("connection", (socket) => {
  shutdownManager.trackSocket(socket);
});

// Graceful shutdown handling
function shutdown(signal) {
  console.log(`\n[LoadBalancer] Received ${signal}. Initiating graceful shutdown...`);

  // Long-lived streams (SSE, WebSockets) would otherwise hold shutdown until the deadline
  const closedStreams = streamRegistry.closeAll();
  if (closedStreams > 0) console.log(`[Shutdown] Closed ${closedStreams} open stream(s).`);

  shutdownManager.initiateShutdown({
    server,
    healthChecker,
    deadlineMs: config.shutdown?.deadlineMs || 10000,
    exitProcess: true
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

export { server, shutdown };
