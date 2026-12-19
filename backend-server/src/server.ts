import { env, usingDefaultJwtSecret, usingDefaultWebhookSecret } from "./config/env.js";
import { createApp } from "./app.js";
import { logger } from "./lib/logger.js";
import { cacheStatus, disconnectCache, waitForCache } from "./lib/cache.js";
import { databaseConfigured, disconnectDatabase } from "./lib/prisma.js";
import { closeJobs, startJobWorker } from "./modules/jobs/queue.js";
import { closeBus } from "./realtime/bus.js";
import { closeAllSse } from "./realtime/sse.js";
import { startTicker, stopTicker } from "./realtime/ticker.js";
import { attachRealtime } from "./realtime/websocket.js";

if (usingDefaultJwtSecret) {
  if (env.NODE_ENV === "production") {
    logger.fatal("JWT_SECRET must be set in production");
    process.exit(1);
  }
  logger.warn("JWT_SECRET is not set; using an insecure development default");
}
if (usingDefaultWebhookSecret) {
  if (env.NODE_ENV === "production") {
    logger.fatal("WEBHOOK_SECRET must be set in production");
    process.exit(1);
  }
  logger.warn("WEBHOOK_SECRET is not set; using an insecure development default");
}

const app = createApp();

void waitForCache();

const server = app.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, database: databaseConfigured ? "configured" : "not configured", cache: cacheStatus() },
    `[${env.SERVER_ID}] Backend server listening on http://localhost:${env.PORT}`,
  );
});

// WebSocket endpoints, the shared ticker and this replica's background-job worker
const closeRealtime = attachRealtime(server);
startTicker();
startJobWorker();

// Keep-alive must outlive the load balancer's pooled sockets to avoid reset races
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`[${env.SERVER_ID}] Received ${signal}. Shutting down gracefully...`);
  // Long-lived connections would otherwise keep server.close() waiting
  stopTicker();
  closeAllSse();
  void closeRealtime();
  server.close(async () => {
    await closeJobs();
    await Promise.allSettled([disconnectDatabase(), disconnectCache(), closeBus()]);
    logger.info(`[${env.SERVER_ID}] Closed all active connections. Server stopped.`);
    process.exit(0);
  });
  server.closeIdleConnections();
  setTimeout(() => {
    logger.error(`[${env.SERVER_ID}] Forcing shutdown after timeout.`);
    process.exit(1);
  }, 8000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
