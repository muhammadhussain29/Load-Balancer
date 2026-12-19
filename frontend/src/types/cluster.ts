/** Shared-state types for the Traffic Control page (Redis-backed features). */

export type RedisStatus = "up" | "down" | "disabled";

export interface RateLimitPolicy {
  enabled: boolean;
  capacity: number;
  refillPerSecond: number;
}

export interface RateLimitStatus extends RateLimitPolicy {
  backend: "redis" | "memory";
  stats: {
    allowed: number;
    rejected: number;
    redisChecks: number;
    memoryChecks: number;
    lastRejectedAt: string | null;
  };
}

export interface ClusterInfo {
  instance_id: string;
  redis: RedisStatus;
  shared_state: boolean;
  rate_limit_backend: "redis" | "memory";
  persistence?: import("./audit").PersistenceStatus;
  uptime_seconds?: number;
}

export type ClusterEventSeverity = "info" | "warning" | "error" | "success";

export interface ClusterEvent {
  id: string;
  type: string;
  severity: ClusterEventSeverity;
  message: string;
  data: Record<string, unknown>;
  instance: string;
  timestamp: string;
}

export interface CacheStats {
  hits: number;
  misses: number;
  bypass: number;
  hit_rate: number;
}
