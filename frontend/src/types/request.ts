/**
 * Query filter parameters for GET /api/dashboard/requests.
 */
export interface RequestFilters {
  page?: number;
  limit?: number;
  method?: string;
  status?: string;
  serverId?: string;
  search?: string;
}

/**
 * Individual recorded HTTP request log entry.
 */
export interface RequestLogItem {
  request_id: string;
  timestamp: string;
  method: string;
  path: string;
  selected_backend: string | null;
  backend_port: number | null;
  status_code: number;
  response_time_ms: number;
  success: boolean;
  error: string | null;
}

/**
 * Paginated request history payload from GET /api/dashboard/requests.
 */
export interface PaginatedRequests {
  page: number;
  limit: number;
  total: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
  requests: RequestLogItem[];
}
