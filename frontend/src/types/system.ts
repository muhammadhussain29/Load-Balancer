export interface HealthEvent {
  id?: number;
  at: string;
  instance: string;
  server_id: string;
  healthy: boolean;
  reason: string | null;
  latency_ms: number | null;
}

export interface HealthHistory {
  items: HealthEvent[];
  source: "database" | "memory";
}

export interface StoredRequest {
  id: number;
  at: string;
  instance: string;
  request_id: string | null;
  method: string;
  path: string;
  status: number;
  server_id: string | null;
  latency_ms: number;
  success: boolean;
  error: string | null;
  retries: number;
}

export interface RequestLogPage {
  items: StoredRequest[];
  next_cursor: number | null;
  source: "database" | "memory";
}

export interface TrafficPoint {
  at: string;
  requests: number;
  errors: number;
  load_test_requests: number;
  avg_latency_ms: number;
  max_latency_ms: number;
}

export interface TrafficHistory {
  minutes: number;
  bucket: string;
  points: TrafficPoint[];
  by_server: { server_id: string; requests: number; errors: number; avg_latency_ms: number }[];
}

export interface HistoryStatus {
  enabled: boolean;
  request_log: boolean;
  queued: number;
  written: number;
  dropped: number;
  write_errors: number;
  last_error: string | null;
  retention_days: { requests: number; health: number; metrics: number };
}

export interface SystemInfo {
  instance_id: string;
  node_env: string;
  uptime_seconds: number;
  listeners: { proxy_port: number; admin_port: number | null; admin_plane_separate: boolean };
  security: {
    admin_api_key: string;
    session_secret: string;
    session_ttl_seconds: number;
    management_read_auth: boolean;
    login_lockout: { max_failures: number; lockout_seconds: number };
    dashboard_users: number;
    users_persistent: boolean;
    cors_allowed_origins: string[];
    allowed_backend_hosts: string[];
    simulation_enabled: boolean;
    simulation_token: string;
  };
  proxy: Record<string, number>;
  retry: Record<string, unknown> & { budget: Record<string, number> };
  circuit_breaker: Record<string, number | boolean>;
  health_check: Record<string, number | string>;
  load_test: Record<string, number>;
  connection: Record<string, number>;
  algorithm: string;
  servers: number;
  persistence: { enabled: boolean; state: string; schema: string; last_error: string | null; last_write_at: string | null };
  history: HistoryStatus;
  redis: "disabled" | "up" | "down";
}
