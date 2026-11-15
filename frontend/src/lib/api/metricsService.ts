import axiosInstance from "../axiosInstance";
import { ApiResponse } from "@/types/api";
import { LoadBalancerMetrics } from "@/types/metrics";

export const metricsService = {
  /**
   * Fetches performance and traffic distribution metrics.
   */
  async getMetrics(): Promise<LoadBalancerMetrics> {
    const response = await axiosInstance.get<ApiResponse<LoadBalancerMetrics>>(
      "/dashboard/metrics"
    );
    return response.data.data;
  },
};
