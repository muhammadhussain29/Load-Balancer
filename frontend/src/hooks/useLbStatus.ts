"use client";

import { useEffect, useState } from "react";
import { dashboardService } from "@/lib/api/dashboardService";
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
 * Lightweight live status of the load balancer for persistent chrome
 * (header, sidebar). Polls the overview endpoint and reports offline on failure.
 */
export function useLbStatus(intervalMs = 5000): LbStatus {
  const [status, setStatus] = useState<LbStatus>({
    online: false,
    loading: true,
    overview: null,
  });

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const overview = await dashboardService.getOverview();
        if (!cancelled) setStatus({ online: true, loading: false, overview });
      } catch {
        if (!cancelled) setStatus((prev) => ({ ...prev, online: false, loading: false }));
      }
    };

    load();
    const timer = setInterval(load, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [intervalMs]);

  return status;
}
