import axiosInstance from "../axiosInstance";
import { ApiResponse } from "@/types/api";
import { BackendServer, ServerFormData, ServerSimulation, ServerSimulationConfig } from "@/types/server";

export const serversService = {
  /**
   * Fetches the status of all configured backend servers.
   */
  async getServers(): Promise<BackendServer[]> {
    const response = await axiosInstance.get<ApiResponse<BackendServer[]>>(
      "/dashboard/servers"
    );
    return response.data.data;
  },

  /**
   * Dynamically adds a new backend server to the pool.
   */
  async createServer(data: ServerFormData): Promise<BackendServer> {
    const response = await axiosInstance.post<ApiResponse<BackendServer>>(
      "/dashboard/servers",
      data
    );
    return response.data.data;
  },

  /**
   * Dynamically updates an existing backend server configuration.
   */
  async updateServer(
    serverId: string,
    data: Partial<ServerFormData>
  ): Promise<BackendServer> {
    const response = await axiosInstance.put<ApiResponse<BackendServer>>(
      `/dashboard/servers/${encodeURIComponent(serverId)}`,
      data
    );
    return response.data.data;
  },

  /**
   * Dynamically removes a backend server from the pool.
   * If drainFirst is true, allows in-flight requests to complete before removal.
   */
  async deleteServer(serverId: string, drainFirst: boolean = false): Promise<BackendServer> {
    const response = await axiosInstance.delete<ApiResponse<BackendServer>>(
      `/dashboard/servers/${encodeURIComponent(serverId)}${drainFirst ? "?drainFirst=true" : ""}`
    );
    return response.data.data;
  },

  /**
   * Places a server into DRAINING state.
   * Receives no new traffic while existing in-flight connections complete cleanly.
   */
  async drainServer(serverId: string): Promise<BackendServer> {
    const response = await axiosInstance.post<ApiResponse<BackendServer>>(
      `/dashboard/servers/${encodeURIComponent(serverId)}/drain`
    );
    return response.data.data;
  },

  /**
   * Restores a draining server back to normal rotation.
   */
  async undrainServer(serverId: string): Promise<BackendServer> {
    const response = await axiosInstance.post<ApiResponse<BackendServer>>(
      `/dashboard/servers/${encodeURIComponent(serverId)}/undrain`
    );
    return response.data.data;
  },

  /**
   * Manually resets a tripped circuit breaker back to CLOSED state.
   */
  async resetCircuitBreaker(serverId: string): Promise<BackendServer> {
    const response = await axiosInstance.post<ApiResponse<BackendServer>>(
      `/dashboard/servers/${encodeURIComponent(serverId)}/circuit-breaker/reset`
    );
    return response.data.data;
  },

  /**
   * Manually enables a backend server in rotation.
   */
  async enableServer(serverId: string): Promise<BackendServer> {
    const response = await axiosInstance.post<ApiResponse<BackendServer>>(
      `/dashboard/servers/${encodeURIComponent(serverId)}/enable`
    );
    return response.data.data;
  },

  /**
   * Manually disables a backend server from receiving traffic.
   */
  async disableServer(serverId: string): Promise<BackendServer> {
    const response = await axiosInstance.post<ApiResponse<BackendServer>>(
      `/dashboard/servers/${encodeURIComponent(serverId)}/disable`
    );
    return response.data.data;
  },

  /**
   * Configures behavior simulation parameters (delay, failure, recovery) for a backend server.
   */
  async setSimulation(
    serverId: string,
    config: ServerSimulationConfig
  ): Promise<BackendServer> {
    const response = await axiosInstance.post<ApiResponse<BackendServer>>(
      `/dashboard/servers/${encodeURIComponent(serverId)}/simulation`,
      config
    );
    return response.data.data;
  },

  /**
   * Fetches the current behavior simulation state for a backend server.
   */
  async getSimulation(
    serverId: string
  ): Promise<{ server_id: string; simulation: ServerSimulation }> {
    const response = await axiosInstance.get<
      ApiResponse<{ server_id: string; simulation: ServerSimulation }>
    >(`/dashboard/servers/${encodeURIComponent(serverId)}/simulation`);
    return response.data.data;
  },
};
