export interface LoadTestConfig {
  totalRequests: number;
  concurrency: number;
  method: string;
  targetPath: string;
  durationSeconds?: number | null;
  timeoutMs?: number;
}

export interface LoadTestProgress {
  totalRequests: number;
  completedRequests: number;
  remainingRequests: number;
  percentComplete: number;
  activeConcurrency: number;
  elapsedTimeMs: number;
  estimatedRemainingTimeMs: number;
}

export interface LoadTestMetrics {
  totalRequests: number;
  completedRequests: number;
  successfulRequests: number;
  failedRequests: number;
  requestsPerSecond: number;
  averageLatencyMs: number;
  minLatencyMs: number;
  maxLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  timeoutCount: number;
  generatorErrorCount: number;
  errorCount: number;
  statusDistribution: Record<string, number>;
  backendDistribution: Record<string, number>;
  errorBreakdown: Record<string, number>;
}

export interface LoadTestSample {
  index: number;
  latencyMs: number;
  statusCode: number | null;
  backend: string | null;
  success: boolean;
  error: string | null;
}

export interface LoadTestSnapshot {
  testId: string;
  status: "idle" | "running" | "completed" | "stopped" | "failed";
  stopReason?: string | null;
  config: LoadTestConfig;
  progress: LoadTestProgress;
  metrics: LoadTestMetrics;
  recentSamples?: LoadTestSample[];
  timestamps: {
    startedAt: string | null;
    completedAt: string | null;
  };
}

export interface StartLoadTestPayload {
  totalRequests: number;
  concurrency?: number;
  method?: string;
  targetPath?: string;
  headers?: Record<string, string>;
  body?: string | object | null;
  durationSeconds?: number | null;
}
