"use client";

import { useCallback } from "react";
import { dashboardService } from "@/lib/api/dashboardService";
import { serversService } from "@/lib/api/serversService";
import { requestsService } from "@/lib/api/requestsService";
import { testService, TestResponse } from "@/lib/api/testService";
import { useLiveTopic } from "@/lib/live/LiveStreamProvider";

const fetchOverview = () => dashboardService.getOverview();
const fetchServers = () => serversService.getServers();
const fetchRecent = () => requestsService.getRequests(1, 25);

/** Overview page data, pushed by the dashboard stream (no polling). */
export function useDashboardData() {
  const overviewTopic = useLiveTopic("overview", fetchOverview);
  const serversTopic = useLiveTopic("servers", fetchServers);
  const requestsTopic = useLiveTopic("requests", fetchRecent);

  const overview = overviewTopic.data;
  const servers = serversTopic.data ?? [];
  const recentRequests = (requestsTopic.data?.requests ?? []).slice(0, 6);
  const loading = overviewTopic.loading || serversTopic.loading;
  const refreshing = overviewTopic.refreshing || serversTopic.refreshing;
  const error = overviewTopic.error ?? serversTopic.error;
  const lastUpdated = overviewTopic.lastUpdated;
  const autoRefresh = !overviewTopic.paused;

  const setAutoRefresh = (value: boolean) => {
    overviewTopic.setPaused(!value);
    serversTopic.setPaused(!value);
    requestsTopic.setPaused(!value);
  };

  const refreshOverview = overviewTopic.refresh;
  const refreshServers = serversTopic.refresh;
  const refreshRequests = requestsTopic.refresh;
  const performFetch = useCallback(async () => {
    await Promise.all([refreshOverview(), refreshServers(), refreshRequests()]);
  }, [refreshOverview, refreshServers, refreshRequests]);

  const handleManualRefresh = performFetch;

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
