"use client";

import { useState } from "react";
import { metricsService } from "@/lib/api/metricsService";
import axiosInstance from "@/lib/axiosInstance";
import { useLiveTopic } from "@/lib/live/LiveStreamProvider";

const getMetrics = () => metricsService.getMetrics();

/** Analytics data, pushed by the dashboard stream (no polling). */
export function useAnalyticsData() {
  const topic = useLiveTopic("metrics", getMetrics);
  const metrics = topic.data;
  const { loading, refreshing, error, lastUpdated } = topic;
  const autoRefresh = !topic.paused;
  const setAutoRefresh = (value: boolean) => topic.setPaused(!value);
  const performFetch = topic.refresh;
  const [sendingProbes, setSendingProbes] = useState<boolean>(false);
  const [probeNotice, setProbeNotice] = useState<string | null>(null);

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
    void performFetch();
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
