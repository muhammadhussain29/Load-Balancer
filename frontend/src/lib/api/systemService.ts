import axiosInstance from "../axiosInstance";
import { ApiResponse } from "@/types/api";
import type { DashboardUser, Role } from "@/types/auth";
import type { HealthHistory, RequestLogPage, SystemInfo, TrafficHistory } from "@/types/system";

export interface RequestLogQuery {
  limit?: number;
  before?: number | null;
  serverId?: string;
  status?: string;
  method?: string;
  search?: string;
}

const clean = (params: object) =>
  Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""));

export const systemService = {
  async getSystem(): Promise<SystemInfo> {
    return (await axiosInstance.get<ApiResponse<SystemInfo>>("/dashboard/system")).data.data;
  },
  async getHealthHistory(serverId?: string, limit = 100): Promise<HealthHistory> {
    return (await axiosInstance.get<ApiResponse<HealthHistory>>("/dashboard/health-history", { params: clean({ serverId, limit }) })).data.data;
  },
  async getRequestLog(query: RequestLogQuery): Promise<RequestLogPage> {
    return (await axiosInstance.get<ApiResponse<RequestLogPage>>("/dashboard/request-log", { params: clean(query) })).data.data;
  },
  async getTrafficHistory(minutes: number): Promise<TrafficHistory> {
    return (await axiosInstance.get<ApiResponse<TrafficHistory>>("/dashboard/metrics/history", { params: { minutes } })).data.data;
  },
};

export const userService = {
  async list(): Promise<{ users: DashboardUser[]; persistent: boolean }> {
    return (await axiosInstance.get<ApiResponse<{ users: DashboardUser[]; persistent: boolean }>>("/dashboard/users")).data.data;
  },
  async create(username: string, password: string, role: Role): Promise<DashboardUser> {
    return (await axiosInstance.post<ApiResponse<DashboardUser>>("/dashboard/users", { username, password, role })).data.data;
  },
  async update(username: string, changes: { role?: Role; password?: string }): Promise<DashboardUser> {
    return (await axiosInstance.put<ApiResponse<DashboardUser>>(`/dashboard/users/${encodeURIComponent(username)}`, changes)).data.data;
  },
  async remove(username: string): Promise<void> {
    await axiosInstance.delete(`/dashboard/users/${encodeURIComponent(username)}`);
  },
  /** Own password: goes through the BFF auth route, which swaps the session cookie. */
  async changeOwnPassword(currentPassword: string, newPassword: string): Promise<void> {
    const res = await fetch("/api/auth/password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    });
    if (!res.ok) {
      const payload = await res.json().catch(() => null);
      throw new Error(payload?.message ?? "Password change failed");
    }
  },
};
