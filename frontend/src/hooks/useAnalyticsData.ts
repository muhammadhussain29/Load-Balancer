"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { metricsService } from "@/lib/api/metricsService";
import { LoadBalancerMetrics } from "@/types/metrics";
import axiosInstance from "@/lib/axiosInstance";

export function useAnalyticsData(autoRefreshInterval: number = 3000) {
  const [metrics, setMetrics] = useState<LoadBalancerMetrics | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [sendingProbes, setSendingProbes] = useState<boolean>(false);
  const [probeNotice, setProbeNotice] = useState<string | null>(null);

  const isMountedRef = useRef<boolean>(true);

  const performFetch = useCallback(async () => {
    try {
      const data = await metricsService.getMetrics();
      if (isMountedRef.current) {
        setMetrics(data);
        setError(null);
        setLastUpdated(new Date());
      }
    } catch (err: unknown) {
      if (isMountedRef.current) {
        const msg =
          err instanceof Error
            ? err.message
            : "Failed to load metrics from load balancer";
        setError(msg);
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  // Initial load
  useEffect(() => {
    isMountedRef.current = true;
    let isIgnored = false;

    async function initialLoad() {
      await performFetch();
    }

    initialLoad();

    return () => {
      isIgnored = true;
      isMountedRef.current = !isIgnored && false;
    };
  }, [performFetch]);

  // Periodic polling
  useEffect(() => {
    if (!autoRefresh) return;

    const interval = setInterval(() => {
      performFetch();
    }, autoRefreshInterval);

    return () => clearInterval(interval);
  }, [autoRefresh, autoRefreshInterval, performFetch]);

  // Helper to dispatch N test requests through the load balancer
  const sendTestBurst = async (count: number = 6) => {
    setSendingProbes(true);
    setProbeNotice(`Sending ${count} test requests across cluster...`);
    try {
      const hits: string[] = [];
      for (let i = 0; i < count; i++) {
        const res = await axiosInstance.get(`/test?burst=${i}`);
        if (res.data?.server_id) {
          hits.push(res.data.server_id);
        }
      }
      setProbeNotice(
        `Dispatched ${count} requests! Routed: [${hits.join(" → ")}]`
      );
      await performFetch();
      setTimeout(() => setProbeNotice(null), 4000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Burst failed";
      setProbeNotice(`Burst failed: ${msg}`);
      setTimeout(() => setProbeNotice(null), 3000);
    } finally {
      setSendingProbes(false);
    }
  };

  const manualRefresh = () => {
    setRefreshing(true);
    performFetch();
  };

  return {
    metrics,
    loading,
    refreshing,
    error,
    autoRefresh,
    lastUpdated,
    sendingProbes,
    probeNotice,
    setAutoRefresh,
    refresh: manualRefresh,
    sendTestBurst,
  };
}
