import axiosInstance from "../axiosInstance";
import { ApiResponse } from "@/types/api";
import { AuditEntity, AuditOutcome, AuditPage } from "@/types/audit";

export interface AuditQuery {
  limit?: number;
  before?: number | null;
  outcome?: AuditOutcome | "";
  entity?: AuditEntity | "";
}

export const auditService = {
  async list({ limit = 30, before, outcome, entity }: AuditQuery = {}): Promise<AuditPage> {
    const params: Record<string, string | number> = { limit };
    if (before) params.before = before;
    if (outcome) params.outcome = outcome;
    if (entity) params.entity = entity;
    const res = await axiosInstance.get<ApiResponse<AuditPage>>("/dashboard/audit", { params });
    return res.data.data;
  },
};
