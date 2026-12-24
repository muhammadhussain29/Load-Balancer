"use client";

import React, { useState } from "react";
import { StoredRequestLog } from "@/components/requests/StoredRequestLog";
import {
  RotateCcw,
  Radio,
  Send,
  AlertCircle,
  History,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { useRequestHistory } from "@/hooks/useRequestHistory";
import { RequestFilters } from "@/components/requests/RequestFilters";
import { RequestHistoryTable } from "@/components/requests/RequestHistoryTable";
import { RequestDetailsModal } from "@/components/requests/RequestDetailsModal";
import axiosInstance from "@/lib/axiosInstance";

export default function RequestsPage() {
  const {
    requests,
    page,
    limit,
    totalPages,
    total,
    hasNext,
    hasPrev,
    loading,
    refreshing,
    error,
    autoRefresh,
    selectedRequest,
    isFiltered,
    search,
    method,
    status,
    serverId,
    setPage,
    setSearch,
    setMethod,
    setStatus,
    setServerId,
    setLimit,
    resetFilters,
    setSelectedRequest,
    setAutoRefresh,
    refresh,
  } = useRequestHistory();

  const [sendingProbe, setSendingProbe] = useState(false);
  const [probeNotice, setProbeNotice] = useState<string | null>(null);

  // Helper to send a live test request through the load balancer
  const handleSendTestProbe = async () => {
    try {
      setSendingProbe(true);
      // Dispatch probe request directly to the proxy root
      const res = await axiosInstance.get("/test?probe=" + Date.now());
      setProbeNotice(
        `Dispatched probe! Routed to: ${res.data.server_id || "backend"} (${res.status} OK)`
      );
      refresh();
      setTimeout(() => setProbeNotice(null), 3000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Probe failed";
      setProbeNotice(`Probe failed: ${msg}`);
      setTimeout(() => setProbeNotice(null), 3000);
    } finally {
      setSendingProbe(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Request History
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
              <History className="h-3 w-3 text-zinc-500" />
              {total} recorded
            </span>
          </div>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Real-time telemetry and audit logs of incoming requests routed across backend servers.
          </p>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Dispatch Live Request Probe */}
          <Button
            variant="outline"
            size="sm"
            onClick={handleSendTestProbe}
            disabled={sendingProbe}
            className="text-xs"
            title="Dispatch a test HTTP request through the load balancer"
          >
            {sendingProbe ? (
              <Spinner size="sm" className="mr-1.5" />
            ) : (
              <Send className="mr-1.5 h-3.5 w-3.5 text-blue-500" />
            )}
            Send Test Request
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
            disabled={loading || refreshing}
            className="text-xs"
            title="Refresh request history"
          >
            <RotateCcw
              className={`mr-1.5 h-3.5 w-3.5 ${
                refreshing || loading ? "animate-spin text-zinc-400" : ""
              }`}
            />
            Refresh
          </Button>
        </div>
      </div>

      {/* Notice Banner if probe dispatched */}
      {probeNotice && (
        <div className="rounded-lg bg-blue-50 px-4 py-2 text-xs font-medium text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60 animate-in fade-in duration-200">
          {probeNotice}
        </div>
      )}

      {/* Error state alert */}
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

      {/* Filters Bar */}
      <RequestFilters
        search={search}
        onSearchChange={setSearch}
        method={method}
        onMethodChange={setMethod}
        status={status}
        onStatusChange={setStatus}
        serverId={serverId}
        onServerIdChange={setServerId}
        limit={limit}
        onLimitChange={setLimit}
        onReset={resetFilters}
        isFiltered={isFiltered}
      />

      {/* Request History Table */}
      <RequestHistoryTable
        requests={requests}
        page={page}
        totalPages={totalPages}
        total={total}
        limit={limit}
        hasNext={hasNext}
        hasPrev={hasPrev}
        loading={loading}
        onPageChange={setPage}
        onSelectRequest={setSelectedRequest}
        onResetFilters={resetFilters}
        isFiltered={isFiltered}
      />

      {/* Details Modal */}
      <RequestDetailsModal
        request={selectedRequest}
        onClose={() => setSelectedRequest(null)}
      />

      {/* Durable, filterable history across replicas (Postgres) */}
      <StoredRequestLog />
    </div>
  );
}
