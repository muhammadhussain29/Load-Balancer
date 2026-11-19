/**
 * Algorithm metadata and configuration types.
 */
export interface AlgorithmInfo {
  id: string;
  name: string;
  description: string;
  formula: string;
  workloadFit: string;
}

export interface AlgorithmConfigResponse {
  activeAlgorithm: string;
  supportedAlgorithms: AlgorithmInfo[];
}

export interface SetAlgorithmResponse {
  activeAlgorithm: string;
  name: string;
  description: string;
}
