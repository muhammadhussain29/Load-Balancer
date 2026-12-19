"use client";

import React from "react";
import {
  Activity,
  CheckCircle2,
  XCircle,
  Server,
  Clock,
  Percent,
  AlertTriangle,
  RefreshCw,
  ZapOff,
  Zap,
  Ban,
} from "lucide-react";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { SystemOverviewCard } from "@/components/dashboard/SystemOverviewCard";
import { RecentActivityTable } from "@/components/dashboard/RecentActivityTable";
import { Button } from "@/components/ui/Button";
import { useDashboardData } from "@/hooks/useDashboardData";

export default function DashboardPage() {
  const {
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
    refresh,
    sendTestRequest,
  } = useDashboardData(3000);

  const openCircuits = servers.filter((s) => s.circuit_breaker?.state === "OPEN");
  const drainingServers = servers.filter((s) => s.draining);

  return (
    <div className="space-y-6">
      {/* Header with Title, Status & Controls */}
      <DashboardHeader
        status={overview?.load_balancer_status}
        algorithm={overview?.algorithm}
        lastUpdated={lastUpdated}
        refreshing={refreshing}
        autoRefresh={autoRefresh}
        onRefresh={refresh}
        onToggleAutoRefresh={() => setAutoRefresh(!autoRefresh)}
        onSendTestRequest={sendTestRequest}
      />

      {/* Circuit Breaker Alert Banner */}
      {openCircuits.length > 0 && (
        <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50/90 p-4 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          <div className="flex items-center gap-2.5">
            <ZapOff className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <div>
              <span className="font-semibold">Circuit Breaker Alert: </span>
              <span>
                {openCircuits.length} backend node(s) ({openCircuits.map((s) => s.server_id).join(", ")}) currently tripped into OPEN state due to repeated upstream failures. Traffic is fast-failed.
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Draining Alert Banner */}
      {drainingServers.length > 0 && (
        <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/90 p-4 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
          <div className="flex items-center gap-2.5">
            <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-amber-600 dark:text-amber-400" />
            <div>
              <span className="font-semibold">Server Draining: </span>
              <span>
                {drainingServers.length} backend node(s) ({drainingServers.map((s) => s.server_id).join(", ")}) currently draining. In-flight requests are finishing cleanly before removal/maintenance.
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Backend Connection Error Alert */}
      {error && !loading && (
        <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50/80 p-4 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <div>
              <span className="font-semibold">Unable to connect to Load Balancer: </span>
              <span>{error}</span>
              <p className="mt-0.5 text-rose-600 dark:text-rose-400">
                Ensure the Load Balancer backend service is running on <code>http://localhost:9000</code>.
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={refresh}
            className="border-rose-300 bg-white hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60"
          >
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {/* Total Requests */}
        <KpiCard
          title="Total Requests"
          value={overview?.total_requests?.toLocaleString() ?? 0}
          description="Inbound requests"
          icon={<Activity className="h-4 w-4" />}
          iconColor="text-indigo-600 dark:text-indigo-400"
          iconBg="bg-indigo-50 dark:bg-indigo-950/60"
          loading={loading}
        />

        {/* Successful Requests */}
        <KpiCard
          title="Successful"
          value={overview?.successful_requests?.toLocaleString() ?? 0}
          description="HTTP 2xx & 3xx"
          icon={<CheckCircle2 className="h-4 w-4" />}
          iconColor="text-emerald-600 dark:text-emerald-400"
          iconBg="bg-emerald-50 dark:bg-emerald-950/60"
          badgeText="OK"
          badgeVariant="success"
          loading={loading}
        />

        {/* Failed Requests */}
        <KpiCard
          title="Failed"
          value={overview?.failed_requests?.toLocaleString() ?? 0}
          description="Errors (excl. 429)"
          icon={<XCircle className="h-4 w-4" />}
          iconColor="text-rose-600 dark:text-rose-400"
          iconBg="bg-rose-50 dark:bg-rose-950/60"
          badgeText={overview && overview.failed_requests > 0 ? "Errors" : "None"}
          badgeVariant={overview && overview.failed_requests > 0 ? "danger" : "default"}
          loading={loading}
        />

        {/* Safe Retries */}
        <KpiCard
          title="Safe Retries"
          value={overview?.total_retries?.toLocaleString() ?? 0}
          description="Alternate node dispatches"
          icon={<RefreshCw className="h-4 w-4" />}
          iconColor="text-purple-600 dark:text-purple-400"
          iconBg="bg-purple-50 dark:bg-purple-950/60"
          badgeText={(overview?.total_retries || 0) > 0 ? "Active" : "None"}
          badgeVariant={(overview?.total_retries || 0) > 0 ? "warning" : "default"}
          loading={loading}
        />

        {/* Active Backend Servers */}
        <KpiCard
          title="Active Nodes"
          value={
            overview
              ? `${overview.active_servers} / ${overview.total_servers}`
              : "0 / 3"
          }
          description="Eligible backends"
          icon={<Server className="h-4 w-4" />}
          iconColor="text-blue-600 dark:text-blue-400"
          iconBg="bg-blue-50 dark:bg-blue-950/60"
          badgeText="Healthy"
          badgeVariant="success"
          loading={loading}
        />

        {/* Cache Hit Rate (backend X-Cache, Redis) */}
        <KpiCard
          title="Cache Hit Rate"
          value={`${overview?.cache?.hit_rate ?? 0}%`}
          description={`${overview?.cache?.hits ?? 0} hits / ${overview?.cache?.misses ?? 0} misses`}
          icon={<Zap className="h-4 w-4" />}
          iconColor="text-teal-600 dark:text-teal-400"
          iconBg="bg-teal-50 dark:bg-teal-950/60"
          loading={loading}
        />

        {/* Rate limited (429) */}
        <KpiCard
          title="Rate Limited"
          value={overview?.rate_limited_requests?.toLocaleString() ?? 0}
          description="Rejected with 429"
          icon={<Ban className="h-4 w-4" />}
          iconColor="text-orange-600 dark:text-orange-400"
          iconBg="bg-orange-50 dark:bg-orange-950/60"
          badgeText={(overview?.rate_limited_requests || 0) > 0 ? "Throttling" : "None"}
          badgeVariant={(overview?.rate_limited_requests || 0) > 0 ? "warning" : "default"}
          loading={loading}
        />

        {/* Average Latency */}
        <KpiCard
          title="Avg Latency"
          value={overview ? `${overview.average_response_time} ms` : "0 ms"}
          description="Round-trip time"
          icon={<Clock className="h-4 w-4" />}
          iconColor="text-amber-600 dark:text-amber-400"
          iconBg="bg-amber-50 dark:bg-amber-950/60"
          loading={loading}
        />

        {/* Success Rate */}
        <KpiCard
          title="Success Rate"
          value={`${successRate}%`}
          description="Reliability metric"
          icon={<Percent className="h-4 w-4" />}
          iconColor="text-teal-600 dark:text-teal-400"
          iconBg="bg-teal-50 dark:bg-teal-950/60"
          badgeText={successRate >= 95 ? "High" : "Degraded"}
          badgeVariant={successRate >= 95 ? "success" : "warning"}
          loading={loading}
        />
      </div>

      {/* Main Grid: System Overview & Recent Activity */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* System Overview (5 cols) */}
        <div className="lg:col-span-5">
          <SystemOverviewCard
            status={overview?.load_balancer_status}
            algorithm={overview?.algorithm}
            totalServers={overview?.total_servers}
            healthyCount={healthyServersCount}
            unhealthyCount={unhealthyServersCount}
            servers={servers}
            loading={loading}
          />
        </div>

        {/* Recent Activity Table (7 cols) */}
        <div className="lg:col-span-7">
          <RecentActivityTable
            requests={recentRequests}
            loading={loading}
          />
        </div>
      </div>
    </div>
  );
}
