import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { env } from "../config/env.js";

/**
 * Behaviour simulation used by the load balancer dashboard to demonstrate failover:
 * artificial latency, intermittent failures, a forced failure status and a "down" mode
 * (connections reset, like a crashed process). Controlled through the internal
 * `/_simulation` endpoint, which the load balancer never exposes publicly.
 *
 * Disabled entirely unless SIMULATION_ENABLED (default: on outside production). When
 * SIMULATION_TOKEN is set, the control endpoint requires it (x-simulation-token).
 */
export const simulation = {
  delay: env.RESPONSE_DELAY,
  failed: false,
  failureStatus: 500,
  /** Percentage (0-100) of application requests answered with failureStatus. */
  failureRate: 0,
  /** Every connection (health checks included) is reset without a response. */
  down: false,
};

export function resetSimulation() {
  simulation.delay = env.RESPONSE_DELAY;
  simulation.failed = false;
  simulation.failureStatus = 500;
  simulation.failureRate = 0;
  simulation.down = false;
}

const state = () =>
  simulation.down
    ? "down"
    : simulation.failed
      ? "failed"
      : simulation.failureRate > 0
        ? "flaky"
        : simulation.delay > 0
          ? "slow"
          : "normal";

function snapshot() {
  return {
    success: true,
    server_id: env.SERVER_ID,
    port: env.PORT,
    simulation: {
      delay: simulation.delay,
      failed: simulation.failed,
      failure_status: simulation.failureStatus,
      failure_rate: simulation.failureRate,
      down: simulation.down,
      state: state(),
    },
  };
}

function authorised(req: Request): boolean {
  if (!env.SIMULATION_TOKEN) return true;
  const provided = req.headers["x-simulation-token"];
  if (typeof provided !== "string") return false;
  const a = crypto.createHash("sha256").update(provided).digest();
  const b = crypto.createHash("sha256").update(env.SIMULATION_TOKEN).digest();
  return crypto.timingSafeEqual(a, b);
}

export const simulationRouter = Router();

simulationRouter.use("/_simulation", (req, res, next) => {
  if (!env.SIMULATION_ENABLED) {
    res.status(404).json({ success: false, error: "Simulation is disabled", code: "SIMULATION_DISABLED" });
    return;
  }
  if (!authorised(req)) {
    res.status(403).json({ success: false, error: "Invalid simulation token", code: "SIMULATION_FORBIDDEN" });
    return;
  }
  next();
});

simulationRouter.get("/_simulation", (_req, res) => {
  res.json(snapshot());
});

simulationRouter.post("/_simulation", (req, res) => {
  const { delay, failed, failure_status, failureStatus, failure_rate, failureRate, down, reset } = req.body ?? {};

  if (reset === true) resetSimulation();
  if (delay !== undefined) {
    const parsed = Number.parseInt(delay, 10);
    if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 30000) simulation.delay = parsed;
  }
  if (failed !== undefined) simulation.failed = Boolean(failed);
  if (down !== undefined) simulation.down = Boolean(down);

  const status = failure_status ?? failureStatus;
  if (status !== undefined) {
    const parsed = Number.parseInt(status, 10);
    if (parsed >= 400 && parsed <= 599) simulation.failureStatus = parsed;
  }
  const rate = failure_rate ?? failureRate;
  if (rate !== undefined) {
    const parsed = Number(rate);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) simulation.failureRate = parsed;
  }

  res.json(snapshot());
});

const simulatedFailure = (res: Response) =>
  res.status(simulation.failureStatus).json({
    status: "unhealthy",
    success: false,
    server_id: env.SERVER_ID,
    port: env.PORT,
    error: `Simulated backend server failure on ${env.SERVER_ID}`,
    code: "SIMULATED_FAILURE",
    timestamp: new Date().toISOString(),
  });

const isProbe = (req: Request) => req.path === "/health" || req.path === "/ready";

/**
 * - down: every connection is reset (health checks included).
 * - failed: every request fails with failureStatus (health checks included).
 * - failureRate: that share of application requests fails; health checks pass, so the
 *   server stays in rotation and retries / the circuit breaker have to cope.
 */
export function failureInjection(req: Request, res: Response, next: NextFunction) {
  if (!env.SIMULATION_ENABLED || req.path === "/_simulation") return next();
  if (simulation.down) {
    req.socket.destroy();
    return;
  }
  if (simulation.failed) return void simulatedFailure(res);
  if (simulation.failureRate > 0 && !isProbe(req) && Math.random() * 100 < simulation.failureRate) {
    return void simulatedFailure(res);
  }
  next();
}

/**
 * Artificial latency for application traffic. Health checks bypass it so the load
 * balancer can tell "slow" apart from "down". Per-request override via ?delay= or x-delay
 * (only while simulation is enabled).
 */
export function latencyInjection(req: Request, _res: Response, next: NextFunction) {
  if (!env.SIMULATION_ENABLED || isProbe(req) || req.path === "/_simulation") return next();

  const override = req.query.delay ?? req.headers["x-delay"];
  const delayMs = override !== undefined ? Number.parseInt(String(override), 10) : simulation.delay;

  if (delayMs > 0 && !Number.isNaN(delayMs)) {
    setTimeout(next, Math.min(delayMs, 30000));
  } else {
    next();
  }
}
