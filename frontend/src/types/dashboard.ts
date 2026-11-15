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
}
