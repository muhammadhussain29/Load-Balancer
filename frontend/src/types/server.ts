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
}

/**
 * Server behavior simulation configuration and state.
 */
export interface ServerSimulation {
  delay: number;
  failed: boolean;
  failure_status?: number;
  state: "normal" | "slow" | "failed";
}

export interface ServerSimulationConfig {
  delay?: number;
  failed?: boolean;
  failure_status?: number;
  state?: "normal" | "slow" | "failed";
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
