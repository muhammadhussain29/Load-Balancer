import axiosInstance from "../axiosInstance";
import { ApiResponse } from "@/types/api";
import { ClusterEvent, ClusterInfo, RateLimitPolicy, RateLimitStatus } from "@/types/cluster";

export const clusterService = {
  async getCluster(): Promise<ClusterInfo> {
    const res = await axiosInstance.get<ApiResponse<ClusterInfo>>("/dashboard/cluster");
    return res.data.data;
  },

  async getRateLimit(): Promise<RateLimitStatus> {
    const res = await axiosInstance.get<ApiResponse<RateLimitStatus>>("/dashboard/rate-limit");
    return res.data.data;
  },

  async updateRateLimit(policy: Partial<RateLimitPolicy>): Promise<RateLimitStatus> {
    const res = await axiosInstance.put<ApiResponse<RateLimitStatus>>("/dashboard/rate-limit", policy);
    return res.data.data;
  },

  async getEvents(limit = 50, type?: string): Promise<ClusterEvent[]> {
    const res = await axiosInstance.get<ApiResponse<ClusterEvent[]>>("/dashboard/events", {
      params: { limit, ...(type ? { type } : {}) },
    });
    return res.data.data;
  },
};
