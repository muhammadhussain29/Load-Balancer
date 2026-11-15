import axiosInstance from "../axiosInstance";
import { ApiResponse } from "@/types/api";
import { LoadBalancerOverview } from "@/types/dashboard";

export const dashboardService = {
  /**
   * Fetches the high-level system overview.
   */
  async getOverview(): Promise<LoadBalancerOverview> {
    const response = await axiosInstance.get<ApiResponse<LoadBalancerOverview>>(
      "/dashboard/overview"
    );
    return response.data.data;
  },
};
