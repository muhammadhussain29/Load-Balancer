import React from "react";
import { CheckCircle2, XCircle, Power, PowerOff, ShieldCheck, ShieldAlert, RefreshCw, ZapOff, Activity } from "lucide-react";
import { Badge } from "@/components/ui/Badge";

interface ServerStatusBadgeProps {
  type: "health" | "enabled" | "routing" | "circuit" | "draining";
  healthy?: boolean;
  enabled?: boolean;
  circuitState?: "CLOSED" | "OPEN" | "HALF_OPEN";
  draining?: boolean;
}

export function ServerStatusBadge({
  type,
  healthy = true,
  enabled = true,
  circuitState = "CLOSED",
  draining = false,
}: ServerStatusBadgeProps) {
  // 1. Health Status (Physical Heartbeat)
  if (type === "health") {
    return healthy ? (
      <Badge variant="success" className="text-[11px] font-medium">
        <CheckCircle2 className="h-3 w-3" />
        Healthy
      </Badge>
    ) : (
      <Badge variant="danger" className="text-[11px] font-medium">
        <XCircle className="h-3 w-3" />
        Unhealthy
      </Badge>
    );
  }

  // 2. Administrative Status (Operator Toggle)
  if (type === "enabled") {
    return enabled ? (
      <Badge variant="outline" className="border-zinc-300 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300 text-[11px]">
        <Power className="h-3 w-3 text-emerald-500" />
        Enabled
      </Badge>
    ) : (
      <Badge variant="warning" className="text-[11px]">
        <PowerOff className="h-3 w-3" />
        Disabled
      </Badge>
    );
  }

  // 3. Circuit Breaker State
  if (type === "circuit") {
    if (circuitState === "OPEN") {
      return (
        <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-rose-700 bg-rose-50 dark:bg-rose-950/40 dark:text-rose-400 px-2 py-0.5 rounded border border-rose-200 dark:border-rose-800">
          <ZapOff className="h-3 w-3 text-rose-500" />
          OPEN
        </span>
      );
    }
    if (circuitState === "HALF_OPEN") {
      return (
        <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-amber-700 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-400 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800">
          <Activity className="h-3 w-3 animate-pulse text-amber-500" />
          HALF_OPEN
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-400 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
        <ShieldCheck className="h-3 w-3 text-emerald-500" />
        CLOSED
      </span>
    );
  }

  // 4. Draining State
  if (type === "draining") {
    return draining ? (
      <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-amber-700 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-400 px-2 py-0.5 rounded-full border border-amber-300 dark:border-amber-800">
        <RefreshCw className="h-3 w-3 animate-spin text-amber-500" />
        Draining
      </span>
    ) : (
      <span className="text-[10px] text-zinc-400 font-mono">None</span>
    );
  }

  // 5. Combined Routing State (Whether the node actually receives traffic)
  if (draining) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 border border-amber-200 dark:border-amber-800">
        <RefreshCw className="h-3 w-3 animate-spin text-amber-500" />
        Draining
      </span>
    );
  }

  if (circuitState === "OPEN") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-400 border border-rose-200 dark:border-rose-800">
        <ZapOff className="h-3 w-3 text-rose-500" />
        Tripped (Circuit Open)
      </span>
    );
  }

  const isInRotation = healthy && enabled;

  return isInRotation ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
      <ShieldCheck className="h-3 w-3" />
      In Rotation
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400 border border-zinc-200 dark:border-zinc-700">
      <ShieldAlert className="h-3 w-3 text-amber-500" />
      {!enabled ? "Paused (Disabled)" : "Excluded (Down)"}
    </span>
  );
}
