import axiosInstance from "../axiosInstance";
import { ApiResponse } from "@/types/api";
import {
  RoutingRule,
  RoutingOverview,
  BackendGroup,
  RuleFormData
} from "@/types/routing";

export const routingService = {
  /**
   * Fetches all routing rules and backend groups summary.
   */
  async getRoutingOverview(): Promise<RoutingOverview> {
    const response = await axiosInstance.get<ApiResponse<RoutingOverview>>(
      "/dashboard/routes"
    );
    return response.data.data;
  },

  /**
   * Fetches all backend groups with live server status.
   */
  async getBackendGroups(): Promise<BackendGroup[]> {
    const response = await axiosInstance.get<ApiResponse<BackendGroup[]>>(
      "/dashboard/backend-groups"
    );
    return response.data.data;
  },

  /**
   * Creates a new routing rule.
   */
  async createRule(
    data: RuleFormData
  ): Promise<{ rule: RoutingRule; warnings: string[] }> {
    const response = await axiosInstance.post<
      ApiResponse<{ rule: RoutingRule; warnings: string[] }>
    >("/dashboard/routes", data);
    return response.data.data;
  },

  /**
   * Updates an existing routing rule.
   */
  async updateRule(
    id: string,
    data: Partial<RuleFormData>
  ): Promise<{ rule: RoutingRule; warnings: string[] }> {
    const response = await axiosInstance.put<
      ApiResponse<{ rule: RoutingRule; warnings: string[] }>
    >(`/dashboard/routes/${encodeURIComponent(id)}`, data);
    return response.data.data;
  },

  /**
   * Deletes a routing rule.
   */
  async deleteRule(id: string): Promise<RoutingRule> {
    const response = await axiosInstance.delete<ApiResponse<RoutingRule>>(
      `/dashboard/routes/${encodeURIComponent(id)}`
    );
    return response.data.data;
  },

  /**
   * Reorders rule priorities in batch.
   */
  async reorderRules(ruleIds: string[]): Promise<RoutingRule[]> {
    const response = await axiosInstance.post<ApiResponse<RoutingRule[]>>(
      "/dashboard/routes/reorder",
      { ruleIds }
    );
    return response.data.data;
  },

  /**
   * Creates a new backend group.
   */
  async createBackendGroup(data: {
    name: string;
    description?: string;
    serverIds: string[];
    fallbackGroup?: string;
  }): Promise<BackendGroup> {
    const response = await axiosInstance.post<ApiResponse<BackendGroup>>(
      "/dashboard/backend-groups",
      data
    );
    return response.data.data;
  },

  /**
   * Updates a backend group.
   */
  async updateBackendGroup(
    name: string,
    data: {
      description?: string;
      serverIds?: string[];
      fallbackGroup?: string;
    }
  ): Promise<BackendGroup> {
    const response = await axiosInstance.put<ApiResponse<BackendGroup>>(
      `/dashboard/backend-groups/${encodeURIComponent(name)}`,
      data
    );
    return response.data.data;
  },

  /**
   * Deletes a backend group.
   */
  async deleteBackendGroup(name: string): Promise<BackendGroup> {
    const response = await axiosInstance.delete<ApiResponse<BackendGroup>>(
      `/dashboard/backend-groups/${encodeURIComponent(name)}`
    );
    return response.data.data;
  }
};
