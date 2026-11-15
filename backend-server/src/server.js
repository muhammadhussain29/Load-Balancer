import { createApp } from "./app.js";

// Helper to parse CLI flags like --port=8001 or --port 8001
function parseArg(flag) {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith(`--${flag}=`)) {
      return args[i].split("=")[1];
    }
    if (args[i] === `--${flag}` && i + 1 < args.length) {
      return args[i + 1];
    }
  }
  return null;
}

const PORT = parseInt(parseArg("port") || process.env.PORT || "8001", 10);
const SERVER_ID = parseArg("id") || process.env.SERVER_ID || `server-${PORT}`;
const RESPONSE_DELAY = parseInt(parseArg("delay") || process.env.RESPONSE_DELAY || "0", 10);

const app = createApp({
  serverId: SERVER_ID,
  port: PORT,
  responseDelay: RESPONSE_DELAY
});

const server = app.listen(PORT, () => {
  console.log(`[${SERVER_ID}] Backend server listening on http://localhost:${PORT}`);
});

// Graceful shutdown
function shutdown(signal) {
  console.log(`[${SERVER_ID}] Received ${signal}. Shutting down gracefully...`);
  server.close(() => {
    console.log(`[${SERVER_ID}] Closed all active connections. Server stopped.`);
    process.exit(0);
  });

  // Force close after 5 seconds if connections linger
  setTimeout(() => {
    console.error(`[${SERVER_ID}] Forcing shutdown after timeout.`);
    process.exit(1);
  }, 5000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
