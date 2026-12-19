/**
 * Real-time aggregated time bucket data point for time-series charts.
 */
export interface TimeSeriesBucket {
  timestamp: string;
  time_label: string;
  total_requests: number;
  successful_requests: number;
  failed_requests: number;
  average_response_time: number;
  min_response_time: number;
  max_response_time: number;
  /** Bucket start as epoch milliseconds (format on the client in the viewer's timezone). */
  bucket_time: number;
  /** Requests per server_id within this bucket. */
  servers: Record<string, number>;
}

/**
 * Traffic distribution item per server.
 */
export interface ServerDistribution {
  requests: number;
  percentage: number;
}

/**
 * Performance metrics breakdown for an individual server.
 */
export interface ServerMetricDetail {
  total_requests: number;
  successful_requests: number;
  failed_requests: number;
  average_response_time: number;
  min_response_time: number;
  max_response_time: number;
}

/**
 * Comprehensive metrics returned by GET /api/dashboard/metrics.
 */
export interface LoadBalancerMetrics {
  total_requests: number;
  successful_requests: number;
  failed_requests: number;
  average_response_time: number;
  min_response_time: number;
  max_response_time: number;
  request_distribution: Record<string, ServerDistribution>;
  per_server_metrics: Record<string, ServerMetricDetail>;
  time_series?: TimeSeriesBucket[];
}
