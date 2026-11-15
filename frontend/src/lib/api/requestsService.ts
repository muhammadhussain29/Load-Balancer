import axiosInstance from "../axiosInstance";
import { ApiResponse } from "@/types/api";
import { PaginatedRequests, RequestFilters } from "@/types/request";

export const requestsService = {
  /**
   * Fetches paginated request history with optional server-side filters.
   * Supports both object options or legacy (page, limit) signature.
   */
  async getRequests(
    filtersOrPage: RequestFilters | number = 1,
    limitArg: number = 20
  ): Promise<PaginatedRequests> {
    const filters: RequestFilters =
      typeof filtersOrPage === "number"
        ? { page: filtersOrPage, limit: limitArg }
        : filtersOrPage;

    const params: Record<string, string | number> = {
      page: filters.page || 1,
      limit: filters.limit || 20,
    };

    if (filters.method && filters.method !== "ALL") {
      params.method = filters.method;
    }

    if (filters.status && filters.status !== "ALL") {
      params.status = filters.status;
    }

    if (filters.serverId && filters.serverId !== "ALL") {
      params.serverId = filters.serverId;
    }

    if (filters.search && filters.search.trim()) {
      params.search = filters.search.trim();
    }

    const response = await axiosInstance.get<ApiResponse<PaginatedRequests>>(
      "/dashboard/requests",
      { params }
    );
    return response.data.data;
  },
};
