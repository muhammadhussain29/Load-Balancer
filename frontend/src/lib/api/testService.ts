import axiosInstance from "../axiosInstance";

export interface TestResponse {
  success: boolean;
  server_id: string;
  port: number;
  method: string;
  path: string;
  message: string;
  timestamp: string;
}

export const testService = {
  /**
   * Sends a probe request to the load balancer at /api/test.
   * This is proxied to the next backend via Round Robin.
   */
  async sendTestRequest(): Promise<TestResponse> {
    const response = await axiosInstance.get<TestResponse>("/test");
    return response.data;
  },
};
