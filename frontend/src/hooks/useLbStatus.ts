"use client";

import { useLiveTopic } from "@/lib/live/LiveStreamProvider";
import type { LoadBalancerOverview } from "@/types/dashboard";

export interface LbStatus {
  online: boolean;
  loading: boolean;
  overview: LoadBalancerOverview | null;
}

/** Human-readable algorithm names keyed by strategy id. */
export function formatAlgorithm(id?: string | null): string {
  if (!id) return "—";
  return id
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * Live status of the load balancer for persistent chrome (header, sidebar), read from
 * the shared dashboard stream. Offline while the stream is disconnected.
 */
export function useLbStatus(): LbStatus {
  const { data, connected, loading } = useLiveTopic("overview");
  return { online: connected && data !== null, loading, overview: data };
}
