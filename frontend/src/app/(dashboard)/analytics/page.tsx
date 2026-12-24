"use client";

import React from "react";
import { StoredTrafficHistoryCard } from "@/components/analytics/StoredTrafficHistoryCard";
import {
  RotateCcw,
  Radio,
  Send,
  AlertCircle,
  BarChart3,
  Clock,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { useAnalyticsData } from "@/hooks/useAnalyticsData";
import { AnalyticsKpiGrid } from "@/components/analytics/AnalyticsKpiGrid";
import { TrafficDistributionPieChart } from "@/components/analytics/TrafficDistributionPieChart";
import { RequestStatusDonutChart } from "@/components/analytics/RequestStatusDonutChart";
import { ServerWorkloadBarChart } from "@/components/analytics/ServerWorkloadBarChart";
import { LatencyComparisonBarChart } from "@/components/analytics/LatencyComparisonBarChart";
import { LatencyTrendLineChart } from "@/components/analytics/LatencyTrendLineChart";
import { ThroughputAreaChart } from "@/components/analytics/ThroughputAreaChart";
import { ServerComparisonTable } from "@/components/analytics/ServerComparisonTable";

export default function AnalyticsPage() {
  const {
    metrics,
    loading,
    refreshing,
    error,
    autoRefresh,
    lastUpdated,
    sendingProbes,
    probeNotice,
    setAutoRefresh,
    refresh,
    sendTestBurst,
  } = useAnalyticsData();

  if (loading && !metrics) {
    return (
      <div className="flex h-96 flex-col items-center justify-center gap-3">
        <Spinner size="lg" />
        <p className="text-xs text-zinc-500 dark:text-zinc-400 animate-pulse">
          Loading load balancer performance metrics...
        </p>
      </div>
    );
  }

  const totalRequests = metrics?.total_requests || 0;
  const successfulRequests = metrics?.successful_requests || 0;
  const failedRequests = metrics?.failed_requests || 0;
  const avgResponseTime = metrics?.average_response_time || 0;
  const minResponseTime = metrics?.min_response_time || 0;
  const maxResponseTime = metrics?.max_response_time || 0;
  const distribution = metrics?.request_distribution || {};
  const perServerMetrics = metrics?.per_server_metrics || {};
  const timeSeries = metrics?.time_series || [];

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Analytics & Performance
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-400">
              <BarChart3 className="h-3 w-3" />
              Recharts Visualizer
            </span>
          </div>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Real-time workload distribution, response latencies, and server comparison telemetry.
          </p>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Dispatch Live Burst Probe */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => sendTestBurst(6)}
            disabled={sendingProbes}
            className="text-xs"
            title="Dispatch 6 test requests across the backend cluster"
          >
            {sendingProbes ? (
              <Spinner size="sm" className="mr-1.5" />
            ) : (
              <Send className="mr-1.5 h-3.5 w-3.5 text-indigo-500" />
            )}
            Simulate Traffic (6 Reqs)
          </Button>

          {/* Auto-refresh toggle */}
          <button
            onClick={() => setAutoRefresh(!autoRefresh)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              autoRefresh
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400"
                : "border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
            title={autoRefresh ? "Live updates from the load balancer (click to pause)" : "Paused (click to resume live updates)"}
          >
            <Radio
              className={`h-3.5 w-3.5 ${
                autoRefresh ? "animate-pulse text-emerald-500" : "text-zinc-400"
              }`}
            />
            <span>{autoRefresh ? "Live" : "Paused"}</span>
          </button>

          {/* Manual Refresh */}
          <Button
            variant="outline"
            size="sm"
            onClick={refresh}
            disabled={refreshing}
            className="text-xs"
            title="Refresh metrics immediately"
          >
            <RotateCcw
              className={`mr-1.5 h-3.5 w-3.5 ${
                refreshing ? "animate-spin text-zinc-400" : ""
              }`}
            />
            Refresh
          </Button>
        </div>
      </div>

      {/* Notice Banner */}
      {probeNotice && (
        <div className="rounded-lg bg-indigo-50 px-4 py-2 text-xs font-medium text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60 animate-in fade-in duration-200">
          {probeNotice}
        </div>
      )}

      {/* Error state */}
      {error && (
        <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{error}</span>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={refresh}
            className="h-7 border-rose-300 text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-900/60"
          >
            Retry
          </Button>
        </div>
      )}

      {/* Top Request Statistics KPI Grid */}
      <AnalyticsKpiGrid
        totalRequests={totalRequests}
        successfulRequests={successfulRequests}
        failedRequests={failedRequests}
        averageResponseTime={avgResponseTime}
        minResponseTime={minResponseTime}
        maxResponseTime={maxResponseTime}
      />

      {/* Visual Chart Row 1: Traffic Distribution & Status Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Pie Chart: Traffic Distribution */}
        <TrafficDistributionPieChart
          distribution={distribution}
          totalRequests={totalRequests}
        />

        {/* Donut Chart: Request Status Breakdown */}
        <RequestStatusDonutChart
          successful={successfulRequests}
          failed={failedRequests}
          total={totalRequests}
        />
      </div>

      {/* Visual Chart Row 2: Workload & Latency Comparison Bar Charts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Bar Chart: Workload (Total / Success / Failed) */}
        <ServerWorkloadBarChart perServerMetrics={perServerMetrics} />

        {/* Bar Chart: Latency Comparison (Avg / Min / Max) */}
        <LatencyComparisonBarChart perServerMetrics={perServerMetrics} />
      </div>

      {/* Visual Chart Row 3: Time-Series Trends (Line & Area Charts) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Line Chart: Latency Trend over Time */}
        <LatencyTrendLineChart timeSeries={timeSeries} />

        {/* Area Chart: Throughput & Volume over Time */}
        <ThroughputAreaChart timeSeries={timeSeries} />
      </div>

      {/* Durable history (Postgres rollups across replicas) */}
      <StoredTrafficHistoryCard />

      {/* Server Performance Comparison Matrix */}
      <ServerComparisonTable
        distribution={distribution}
        perServerMetrics={perServerMetrics}
        totalRequests={totalRequests}
      />

      {/* Telemetry Footer */}
      {lastUpdated && (
        <div className="flex items-center justify-end gap-1.5 text-[11px] text-zinc-400">
          <Clock className="h-3 w-3" />
          <span>Last synchronized: {lastUpdated.toLocaleTimeString()}</span>
        </div>
      )}
    </div>
  );
}
