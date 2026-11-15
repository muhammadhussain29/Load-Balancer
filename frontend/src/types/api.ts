/**
 * Standard API Response envelope matching the Load Balancer backend contract.
 */
export interface ApiResponse<T = unknown> {
  success: boolean;
  message: string;
  data: T;
  errors?: string[];
}

/**
 * Standard Pagination Metadata envelope for list responses.
 */
export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
}
