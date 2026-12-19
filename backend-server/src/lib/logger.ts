import { pino } from "pino";
import { env } from "../config/env.js";

const pretty = env.NODE_ENV === "development" && process.stdout.isTTY;

export const logger = pino({
  level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
  base: { service: "backend", server_id: env.SERVER_ID },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: ["req.headers.authorization", "req.headers.cookie", "req.headers['x-api-key']"],
  ...(pretty ? { transport: { target: "pino-pretty", options: { colorize: true } } } : {}),
});
