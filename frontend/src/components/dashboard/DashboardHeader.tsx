"use client";

import React, { useState } from "react";
import {
  Activity,
  RefreshCw,
  Send,
  Cpu,
  Clock,
  Play,
  Pause,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";

interface DashboardHeaderProps {
  status?: string;
  algorithm?: string;
  lastUpdated?: Date | null;
  refreshing?: boolean;
  autoRefresh?: boolean;
  onRefresh: () => void;
  onToggleAutoRefresh: () => void;
  onSendTestRequest: () => Promise<{ server_id: string; port: number }>;
}

export function DashboardHeader({
  status = "running",
  algorithm = "round-robin",
  lastUpdated,
  refreshing = false,
  autoRefresh = true,
  onRefresh,
  onToggleAutoRefresh,
  onSendTestRequest,
}: DashboardHeaderProps) {
  const { toast } = useToast();
  const [testing, setTesting] = useState(false);

  const handleTestRequest = async () => {
    try {
      setTesting(true);
      const res = await onSendTestRequest();
      toast({
        type: "success",
        title: "Test Request Dispatched",
        message: `Proxied to ${res.server_id} on port ${res.port} via Round Robin`,
      });
    } catch (err: unknown) {
      toast({
        type: "error",
        title: "Test Request Failed",
        message:
          err instanceof Error
            ? err.message
            : "No healthy backend servers responded",
      });
    } finally {
      setTesting(false);
    }
  };

  const statusVariant =
    status === "running" ? "success" : status === "degraded" ? "warning" : "danger";

  return (
    <div className="flex flex-col gap-4 border-b border-zinc-200 pb-6 dark:border-zinc-800 md:flex-row md:items-center md:justify-between">
      {/* Title & Badges */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            Load Balancer Dashboard
          </h1>
          <Badge variant={statusVariant} className="uppercase font-semibold text-[10px]">
            <Activity className="h-3 w-3" />
            {status}
          </Badge>
          <Badge variant="outline" className="font-mono text-[11px] capitalize">
            <Cpu className="h-3 w-3" />
            {algorithm.replace("-", " ")}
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

      {/* Control Actions */}
      <div className="flex flex-wrap items-center gap-2.5">
        {/* Auto Refresh Toggle */}
        <Button
          variant="outline"
          size="sm"
          onClick={onToggleAutoRefresh}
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

        {/* Manual Refresh Button */}
        <Button
          variant="outline"
          size="sm"
          onClick={onRefresh}
          disabled={refreshing}
          className="text-xs"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-zinc-500" : ""}`}
          />
          <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
        </Button>

        {/* Send Test Request Probe Button */}
        <Button
          variant="primary"
          size="sm"
          onClick={handleTestRequest}
          isLoading={testing}
          className="text-xs shadow-xs"
        >
          <Send className="h-3.5 w-3.5" />
          <span>Send Test Request</span>
        </Button>
      </div>
    </div>
  );
}
