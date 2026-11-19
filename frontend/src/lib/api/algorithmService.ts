import axiosInstance from "../axiosInstance";
import { ApiResponse } from "@/types/api";
import { AlgorithmConfigResponse, SetAlgorithmResponse } from "@/types/algorithm";

export const algorithmService = {
  /**
   * Fetches the current active algorithm and the list of supported algorithms.
   */
  async getAlgorithmConfig(): Promise<AlgorithmConfigResponse> {
    const response = await axiosInstance.get<ApiResponse<AlgorithmConfigResponse>>(
      "/dashboard/algorithm"
    );
    return response.data.data;
  },

  /**
   * Switches the active load-balancing algorithm at runtime.
   */
  async setAlgorithm(algorithmId: string): Promise<SetAlgorithmResponse> {
    const response = await axiosInstance.post<ApiResponse<SetAlgorithmResponse>>(
      "/dashboard/algorithm",
      { algorithm: algorithmId }
    );
    return response.data.data;
  },
};
