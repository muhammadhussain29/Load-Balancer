import { env, usingDefaultJwtSecret } from "./config/env.js";
import { createApp } from "./app.js";
import { logger } from "./lib/logger.js";
import { cacheStatus, disconnectCache, waitForCache } from "./lib/cache.js";
import { databaseConfigured, disconnectDatabase } from "./lib/prisma.js";

if (usingDefaultJwtSecret) {
  if (env.NODE_ENV === "production") {
    logger.fatal("JWT_SECRET must be set in production");
    process.exit(1);
  }
  logger.warn("JWT_SECRET is not set; using an insecure development default");
}

const app = createApp();

void waitForCache();

const server = app.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, database: databaseConfigured ? "configured" : "not configured", cache: cacheStatus() },
    `[${env.SERVER_ID}] Backend server listening on http://localhost:${env.PORT}`,
  );
});

// Keep-alive must outlive the load balancer's pooled sockets to avoid reset races
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`[${env.SERVER_ID}] Received ${signal}. Shutting down gracefully...`);
  server.close(async () => {
    await Promise.allSettled([disconnectDatabase(), disconnectCache()]);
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
