export interface CircuitBreakerStatus {
  state: "CLOSED" | "OPEN" | "HALF_OPEN";
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  lastFailureTime: number | null;
  nextAttemptTime: number | null;
}

/**
 * Backend server item returned by GET /api/dashboard/servers.
 */
export interface BackendServer {
  server_id: string;
  name?: string;
  host: string;
  port: number;
  healthy: boolean;
  enabled: boolean;
  weight?: number;
  active_requests?: number;
  simulation?: ServerSimulation;
  circuit_breaker?: CircuitBreakerStatus;
  draining?: boolean;
  draining_started_at?: string | null;
  pending_removal?: boolean;
  total_requests: number;
  successful_requests: number;
  failed_requests: number;
  average_response_time: number;
  health?: ServerHealthInfo;
}

export interface HealthProbe {
  ok: boolean;
  reason: string | null;
  latency_ms: number | null;
  at: string;
}

/** Health-check detail per server (latest probe, last failure, streaks). */
export interface ServerHealthInfo {
  last_check_at: string | null;
  last_probe: HealthProbe | null;
  last_failure: { reason: string | null; at: string } | null;
  consecutive_failures: number;
  consecutive_successes: number;
}

/**
 * Server behavior simulation configuration and state.
 */
export type SimulationState = "normal" | "slow" | "flaky" | "failed" | "down";

export interface ServerSimulation {
  delay: number;
  failed: boolean;
  failure_status?: number;
  /** Percentage of application requests that fail (health checks keep passing). */
  failure_rate?: number;
  /** Connections reset without a response, health checks included. */
  down?: boolean;
  state: SimulationState;
}

export interface ServerSimulationConfig {
  delay?: number;
  failed?: boolean;
  failure_status?: number;
  failure_rate?: number;
  down?: boolean;
  state?: "normal" | "failed" | "down";
}

/**
 * Data shape used for creating or editing backend servers.
 */
export interface ServerFormData {
  server_id?: string;
  name?: string;
  host: string;
  port: number;
  enabled?: boolean;
  weight?: number;
}
