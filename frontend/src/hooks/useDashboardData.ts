"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { dashboardService } from "@/lib/api/dashboardService";
import { serversService } from "@/lib/api/serversService";
import { requestsService } from "@/lib/api/requestsService";
import { testService, TestResponse } from "@/lib/api/testService";
import { LoadBalancerOverview } from "@/types/dashboard";
import { BackendServer } from "@/types/server";
import { RequestLogItem } from "@/types/request";

export function useDashboardData(autoRefreshInterval: number = 3000) {
  const [overview, setOverview] = useState<LoadBalancerOverview | null>(null);
  const [servers, setServers] = useState<BackendServer[]>([]);
  const [recentRequests, setRecentRequests] = useState<RequestLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  // Avoid state updates if unmounted
  const isMountedRef = useRef(true);

  const performFetch = useCallback(async () => {
    try {
      const [overviewData, serversData, requestsData] = await Promise.all([
        dashboardService.getOverview(),
        serversService.getServers(),
        requestsService.getRequests(1, 6),
      ]);

      if (isMountedRef.current) {
        setOverview(overviewData);
        setServers(serversData);
        setRecentRequests(requestsData.requests || []);
        setError(null);
        setLastUpdated(new Date());
      }
    } catch (err: unknown) {
      if (isMountedRef.current) {
        const msg =
          err instanceof Error
            ? err.message
            : "Failed to communicate with Load Balancer";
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

  // Manual refresh trigger
  const handleManualRefresh = useCallback(async () => {
    setRefreshing(true);
    await performFetch();
  }, [performFetch]);

  // Helper to send a test probe request through the load balancer
  const sendTestRequest = useCallback(async (): Promise<TestResponse> => {
    const res = await testService.sendTestRequest();
    await performFetch();
    return res;
  }, [performFetch]);

  // Calculated properties
  const healthyServersCount = servers.filter((s) => s.healthy).length;
  const unhealthyServersCount = servers.filter((s) => !s.healthy).length;
  const successRate =
    overview && overview.total_requests > 0
      ? Number(
          (
            (overview.successful_requests / overview.total_requests) *
            100
          ).toFixed(1)
        )
      : 100;

  return {
    overview,
    servers,
    recentRequests,
    healthyServersCount,
    unhealthyServersCount,
    successRate,
    loading,
    refreshing,
    error,
    lastUpdated,
    autoRefresh,
    setAutoRefresh,
    refresh: handleManualRefresh,
    sendTestRequest,
  };
}
