import type { CacheStats, RateLimitPolicy, RedisStatus } from "./cluster";

/**
 * Overview statistics returned by GET /api/dashboard/overview.
 */
export interface LoadBalancerOverview {
  load_balancer_status: "running" | "stopped" | "degraded";
  algorithm: string;
  total_requests: number;
  successful_requests: number;
  failed_requests: number;
  total_retries?: number;
  active_servers: number;
  total_servers: number;
  average_response_time: number;
  /** Requests rejected with 429 by the client rate limiter (not counted as failures) */
  rate_limited_requests?: number;
  /** Backend cache outcomes observed on proxied responses (X-Cache) */
  cache?: CacheStats;
  instance_id?: string;
  redis?: RedisStatus;
  rate_limit?: RateLimitPolicy;
  /** Long-lived proxied connections (SSE streams, WebSocket tunnels) */
  /** Where the load balancer keeps its configuration (Postgres control plane or memory) */
  persistence?: import("./audit").PersistenceStatus;
  streams?: {
    active: { sse: number; websocket: number };
    total: { sse: number; websocket: number };
    by_server: Record<string, { sse: number; websocket: number }>;
  };
}
