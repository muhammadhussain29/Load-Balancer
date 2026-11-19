import axiosInstance from "../axiosInstance";
import { ApiResponse } from "@/types/api";
import { LoadTestSnapshot, StartLoadTestPayload } from "@/types/loadTest";

export const loadTestService = {
  /**
   * Starts a new controlled load test run.
   */
  async startTest(payload: StartLoadTestPayload): Promise<LoadTestSnapshot> {
    const response = await axiosInstance.post<ApiResponse<LoadTestSnapshot>>(
      "/dashboard/load-tests",
      payload
    );
    return response.data.data;
  },

  /**
   * Fetches the current progress or completed results of a load test.
   */
  async getTest(testId: string): Promise<LoadTestSnapshot> {
    const response = await axiosInstance.get<ApiResponse<LoadTestSnapshot>>(
      `/dashboard/load-tests/${testId}`
    );
    return response.data.data;
  },

  /**
   * Immediately halts a running load test.
   */
  async stopTest(testId: string): Promise<LoadTestSnapshot> {
    const response = await axiosInstance.post<ApiResponse<LoadTestSnapshot>>(
      `/dashboard/load-tests/${testId}/stop`
    );
    return response.data.data;
  },

  /**
   * Retrieves the history of recent load test executions.
   */
  async getHistory(): Promise<LoadTestSnapshot[]> {
    const response = await axiosInstance.get<ApiResponse<LoadTestSnapshot[]>>(
      "/dashboard/load-tests"
    );
    return response.data.data;
  },
};
