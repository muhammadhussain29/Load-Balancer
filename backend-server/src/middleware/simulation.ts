import { Router, type NextFunction, type Request, type Response } from "express";
import { env } from "../config/env.js";

/**
 * Behaviour simulation used by the load balancer dashboard to demonstrate failover:
 * artificial latency and forced failures. Controlled through the internal
 * `/_simulation` endpoint, which the load balancer never exposes publicly.
 */
export const simulation = {
  delay: env.RESPONSE_DELAY,
  failed: false,
  failureStatus: 500,
};

const state = () => (simulation.failed ? "failed" : simulation.delay > 0 ? "slow" : "normal");

function snapshot() {
  return {
    success: true,
    server_id: env.SERVER_ID,
    port: env.PORT,
    simulation: {
      delay: simulation.delay,
      failed: simulation.failed,
      failure_status: simulation.failureStatus,
      state: state(),
    },
  };
}

export const simulationRouter = Router();

simulationRouter.get("/_simulation", (_req, res) => {
  res.json(snapshot());
});

simulationRouter.post("/_simulation", (req, res) => {
  const { delay, failed, failure_status, failureStatus } = req.body ?? {};

  if (delay !== undefined) {
    const parsed = Number.parseInt(delay, 10);
    if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 30000) simulation.delay = parsed;
  }
  if (failed !== undefined) simulation.failed = Boolean(failed);

  const status = failure_status ?? failureStatus;
  if (status !== undefined) {
    const parsed = Number.parseInt(status, 10);
    if (parsed >= 400 && parsed <= 599) simulation.failureStatus = parsed;
  }

  res.json(snapshot());
});

/** When failure is simulated, every request (including /health) fails. */
export function failureInjection(req: Request, res: Response, next: NextFunction) {
  if (req.path === "/_simulation" || !simulation.failed) return next();
  res.status(simulation.failureStatus).json({
    status: "unhealthy",
    success: false,
    server_id: env.SERVER_ID,
    port: env.PORT,
    error: `Simulated backend server failure on ${env.SERVER_ID}`,
    code: "SIMULATED_FAILURE",
    timestamp: new Date().toISOString(),
  });
}

/**
 * Artificial latency for application traffic. Health checks bypass it so the load
 * balancer can tell "slow" apart from "down". Per-request override via ?delay= or x-delay.
 */
export function latencyInjection(req: Request, _res: Response, next: NextFunction) {
  if (req.path === "/health" || req.path === "/ready" || req.path === "/_simulation") return next();

  const override = req.query.delay ?? req.headers["x-delay"];
  const delayMs = override !== undefined ? Number.parseInt(String(override), 10) : simulation.delay;

  if (delayMs > 0 && !Number.isNaN(delayMs)) {
    setTimeout(next, Math.min(delayMs, 30000));
  } else {
    next();
  }
}
