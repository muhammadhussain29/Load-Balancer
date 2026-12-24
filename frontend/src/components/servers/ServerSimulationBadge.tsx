"use client";

import React from "react";
import { AlertOctagon, Clock, CheckCircle2 } from "lucide-react";
import { ServerSimulation } from "@/types/server";

interface ServerSimulationBadgeProps {
  simulation?: ServerSimulation;
  className?: string;
}

export function ServerSimulationBadge({
  simulation,
  className = "",
}: ServerSimulationBadgeProps) {
  if (simulation?.down) {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-100 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-400 ${className}`}
        title="Simulated outage: every connection is reset"
      >
        <AlertOctagon className="h-3 w-3" />
        <span>Down (connections reset)</span>
      </span>
    );
  }

  if (simulation && !simulation.failed && (simulation.failure_rate ?? 0) > 0) {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-400 ${className}`}
        title={`Intermittent failures: ${simulation.failure_rate}% of requests fail${simulation.delay ? `, +${simulation.delay}ms latency` : ""}`}
      >
        <AlertOctagon className="h-3 w-3" />
        <span>Flaky ({simulation.failure_rate}%)</span>
      </span>
    );
  }

  if (!simulation || (!simulation.failed && (!simulation.delay || simulation.delay === 0))) {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400 ${className}`}
        title="Normal response, no artificial latency or failure induced"
      >
        <CheckCircle2 className="h-3 w-3 text-zinc-400" />
        <span>Normal (0ms)</span>
      </span>
    );
  }

  if (simulation.failed) {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400 animate-pulse border border-rose-300 dark:border-rose-800 ${className}`}
        title="Simulated server failure: health check and requests returning HTTP 500"
      >
        <AlertOctagon className="h-3 w-3 text-rose-600 dark:text-rose-400" />
        <span>Failure Induced ({simulation.failure_status || 500})</span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400 border border-amber-300 dark:border-amber-800 ${className}`}
      title={`Artificial response delay: +${simulation.delay}ms`}
    >
      <Clock className="h-3 w-3 text-amber-600 dark:text-amber-400" />
      <span>Slow (+{simulation.delay}ms)</span>
    </span>
  );
}
