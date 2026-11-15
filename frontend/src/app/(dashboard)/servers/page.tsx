"use client";

import React, { useState } from "react";
import {
  Server,
  ShieldCheck,
  XCircle,
  PowerOff,
  RefreshCw,
  Clock,
  Play,
  Pause,
  AlertTriangle,
  Info,
  Plus,
  ZapOff,
} from "lucide-react";
import { ServerTable } from "@/components/servers/ServerTable";
import { AddServerModal } from "@/components/servers/AddServerModal";
import { EditServerModal } from "@/components/servers/EditServerModal";
import { DeleteServerDialog } from "@/components/servers/DeleteServerDialog";
import { ServerSimulationSection } from "@/components/servers/ServerSimulationSection";
import { ServerSimulationModal } from "@/components/servers/ServerSimulationModal";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { useServersData } from "@/hooks/useServersData";
import { BackendServer } from "@/types/server";

export default function ServersPage() {
  const {
    servers,
    totalServers,
    healthyCount,
    unhealthyCount,
    disabledCount,
    drainingCount,
    trippedCircuitsCount,
    inRotationCount,
    loading,
    refreshing,
    error,
    lastUpdated,
    autoRefresh,
    setAutoRefresh,
    refresh,
    enableServer,
    disableServer,
    drainServer,
    undrainServer,
    resetCircuitBreaker,
    createServer,
    updateServer,
    deleteServer,
    setSimulation,
    restoreServer,
    resetAllSimulations,
  } = useServersData(3000);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingServer, setEditingServer] = useState<BackendServer | null>(null);
  const [deletingServer, setDeletingServer] = useState<BackendServer | null>(null);
  const [simulatingServer, setSimulatingServer] = useState<BackendServer | null>(null);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 border-b border-zinc-200 pb-6 dark:border-zinc-800 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
              Backend Server Fleet
            </h1>
            <Badge
              variant={inRotationCount > 0 ? "success" : "danger"}
              className="font-mono text-xs"
            >
              <Server className="h-3 w-3" />
              {inRotationCount} of {totalServers} Active
            </Badge>
          </div>
          <p className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
            <Clock className="h-3.5 w-3.5" />
            <span>
              Last updated:{" "}
              {lastUpdated ? lastUpdated.toLocaleTimeString() : "Fetching data..."}
            </span>
          </p>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="primary"
            size="sm"
            onClick={() => setIsAddModalOpen(true)}
            className="text-xs"
          >
            <Plus className="h-3.5 w-3.5 mr-1" />
            <span>Add Backend Server</span>
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setAutoRefresh(!autoRefresh)}
            className="text-xs"
            title={autoRefresh ? "Pause auto-polling (3s)" : "Resume auto-polling (3s)"}
          >
            {autoRefresh ? (
              <>
                <Pause className="h-3.5 w-3.5 text-emerald-500" />
                <span>Auto (3s)</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 text-zinc-400" />
                <span>Paused</span>
              </>
            )}
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={refresh}
            disabled={refreshing}
            className="text-xs"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-zinc-500" : ""}`}
            />
            <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
          </Button>
        </div>
      </div>

      {/* Error Alert */}
      {error && !loading && (
        <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={refresh}
            className="border-rose-300 bg-white hover:bg-rose-100"
          >
            Retry
          </Button>
        </div>
      )}

      {/* Fleet Summary KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          title="Total Configured"
          value={totalServers}
          description="Total backend nodes"
          icon={<Server className="h-4 w-4" />}
          iconColor="text-blue-600 dark:text-blue-400"
          iconBg="bg-blue-50 dark:bg-blue-950/60"
          loading={loading}
        />

        <KpiCard
          title="In Rotation"
          value={inRotationCount}
          description={`${healthyCount} healthy of ${totalServers}`}
          icon={<ShieldCheck className="h-4 w-4" />}
          iconColor="text-emerald-600 dark:text-emerald-400"
          iconBg="bg-emerald-50 dark:bg-emerald-950/60"
          badgeText={`${inRotationCount} receiving`}
          badgeVariant="success"
          loading={loading}
        />

        <KpiCard
          title="Draining Nodes"
          value={drainingCount}
          description="Finishing active requests"
          icon={<RefreshCw className="h-4 w-4" />}
          iconColor="text-amber-600 dark:text-amber-400"
          iconBg="bg-amber-50 dark:bg-amber-950/60"
          badgeText={drainingCount > 0 ? "Draining" : "None"}
          badgeVariant={drainingCount > 0 ? "warning" : "default"}
          loading={loading}
        />

        <KpiCard
          title="Tripped Circuits"
          value={trippedCircuitsCount}
          description="Circuit OPEN backends"
          icon={<ZapOff className="h-4 w-4" />}
          iconColor="text-rose-600 dark:text-rose-400"
          iconBg="bg-rose-50 dark:bg-rose-950/60"
          badgeText={trippedCircuitsCount > 0 ? "Tripped" : "All Closed"}
          badgeVariant={trippedCircuitsCount > 0 ? "danger" : "default"}
          loading={loading}
        />

        <KpiCard
          title="Unhealthy Nodes"
          value={unhealthyCount}
          description="Failed heartbeat check"
          icon={<XCircle className="h-4 w-4" />}
          iconColor="text-rose-600 dark:text-rose-400"
          iconBg="bg-rose-50 dark:bg-rose-950/60"
          badgeText={unhealthyCount > 0 ? "Critical" : "All Good"}
          badgeVariant={unhealthyCount > 0 ? "danger" : "default"}
          loading={loading}
        />

        <KpiCard
          title="Disabled Nodes"
          value={disabledCount}
          description="Manually paused"
          icon={<PowerOff className="h-4 w-4" />}
          iconColor="text-zinc-600 dark:text-zinc-400"
          iconBg="bg-zinc-50 dark:bg-zinc-800"
          badgeText={disabledCount > 0 ? "Paused" : "None"}
          badgeVariant={disabledCount > 0 ? "warning" : "default"}
          loading={loading}
        />
      </div>

      {/* Architectural Guidance Banner */}
      <div className="flex items-start gap-3 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/30 dark:text-zinc-400">
        <Info className="h-4 w-4 text-zinc-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="font-semibold text-zinc-800 dark:text-zinc-200">
            Routing Eligibility & Reliability Policy
          </p>
          <p>
            The load balancer forwards traffic <strong>only</strong> to servers that are{" "}
            <strong>Healthy, Enabled, NOT Draining, and have CLOSED circuits</strong>. If a backend fails repeatedly, its circuit breaker trips to <code>OPEN</code> to fast-fail and isolate damage. Draining servers gracefully complete active requests without receiving new ones.
          </p>
        </div>
      </div>

      {/* Fleet Behavior Simulation Section */}
      <ServerSimulationSection
        servers={servers}
        onSetSimulation={setSimulation}
        onRestoreServer={restoreServer}
        onResetAll={resetAllSimulations}
      />

      {/* Main Server Fleet Table */}
      <ServerTable
        servers={servers}
        loading={loading}
        onEnable={enableServer}
        onDisable={disableServer}
        onDrain={drainServer}
        onUndrain={undrainServer}
        onResetCircuit={resetCircuitBreaker}
        onEdit={(server) => setEditingServer(server)}
        onDelete={(server) => setDeletingServer(server)}
        onSimulate={(server) => setSimulatingServer(server)}
      />

      {/* Add Server Modal */}
      <AddServerModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onSubmit={createServer}
      />

      {/* Edit Server Modal */}
      <EditServerModal
        server={editingServer}
        isOpen={Boolean(editingServer)}
        onClose={() => setEditingServer(null)}
        onSubmit={updateServer}
      />

      {/* Delete Server Dialog */}
      <DeleteServerDialog
        server={deletingServer}
        isOpen={Boolean(deletingServer)}
        onClose={() => setDeletingServer(null)}
        onConfirm={deleteServer}
      />

      {/* Server Simulation Modal */}
      <ServerSimulationModal
        server={simulatingServer}
        isOpen={Boolean(simulatingServer)}
        onClose={() => setSimulatingServer(null)}
        onSubmit={setSimulation}
      />
    </div>
  );
}
