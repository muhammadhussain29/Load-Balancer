import React from "react";
import { Server, CheckCircle2, XCircle, Cpu, Radio } from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Skeleton } from "@/components/ui/Skeleton";
import { BackendServer } from "@/types/server";

interface SystemOverviewCardProps {
  status?: string;
  algorithm?: string;
  totalServers?: number;
  healthyCount?: number;
  unhealthyCount?: number;
  servers?: BackendServer[];
  loading?: boolean;
}

export function SystemOverviewCard({
  status = "running",
  algorithm = "round-robin",
  totalServers = 3,
  healthyCount = 3,
  unhealthyCount = 0,
  servers = [],
  loading = false,
}: SystemOverviewCardProps) {
  if (loading) {
    return (
      <Card className="h-full">
        <CardHeader>
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-64" />
        </CardHeader>
        <CardContent className="space-y-4">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-16 w-full" />
        </CardContent>
      </Card>
    );
  }

  const healthPercentage =
    totalServers > 0 ? Math.round((healthyCount / totalServers) * 100) : 0;

  return (
    <Card className="h-full">
      <CardHeader>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-emerald-500 animate-pulse" />
            <CardTitle>System Overview</CardTitle>
          </div>
          <Badge
            variant={status === "running" ? "success" : "danger"}
            className="uppercase text-[10px]"
          >
            {status}
          </Badge>
        </div>
        <CardDescription>
          Backend fleet health and load balancing configuration.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Core Attributes Grid */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-zinc-200 bg-zinc-50/50 p-3 dark:border-zinc-800 dark:bg-zinc-900/30">
            <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              Algorithm
            </span>
            <div className="mt-1 flex items-center gap-1.5 font-semibold text-sm capitalize text-zinc-900 dark:text-zinc-100">
              <Cpu className="h-3.5 w-3.5 text-zinc-400" />
              {algorithm.replace("-", " ")}
            </div>
          </div>

          <div className="rounded-lg border border-zinc-200 bg-zinc-50/50 p-3 dark:border-zinc-800 dark:bg-zinc-900/30">
            <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              Total Fleet
            </span>
            <div className="mt-1 flex items-center gap-1.5 font-semibold text-sm text-zinc-900 dark:text-zinc-100">
              <Server className="h-3.5 w-3.5 text-blue-500" />
              {totalServers} Nodes
            </div>
          </div>

          <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 dark:border-emerald-900/40 dark:bg-emerald-950/20">
            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
              Healthy Nodes
            </span>
            <div className="mt-1 flex items-center gap-1.5 font-semibold text-sm text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              {healthyCount} Online
            </div>
          </div>

          <div className="rounded-lg border border-rose-200 bg-rose-50/40 p-3 dark:border-rose-900/40 dark:bg-rose-950/20">
            <span className="text-[11px] font-medium text-rose-700 dark:text-rose-400">
              Unhealthy Nodes
            </span>
            <div className="mt-1 flex items-center gap-1.5 font-semibold text-sm text-rose-800 dark:text-rose-300">
              <XCircle className="h-3.5 w-3.5 text-rose-500" />
              {unhealthyCount} Down
            </div>
          </div>
        </div>

        {/* Fleet Health Bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-zinc-700 dark:text-zinc-300">
              Fleet Availability Ratio
            </span>
            <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
              {healthPercentage}%
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
            <div
              className={`h-full transition-all duration-500 ${
                healthPercentage === 100
                  ? "bg-emerald-500"
                  : healthPercentage >= 50
                  ? "bg-amber-500"
                  : "bg-rose-500"
              }`}
              style={{ width: `${healthPercentage}%` }}
            />
          </div>
        </div>

        {/* Individual Node Badges */}
        <div className="space-y-2 pt-1">
          <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Configured Backend Nodes
          </span>
          <div className="flex flex-wrap gap-2">
            {servers.length > 0 ? (
              servers.map((s) => (
                <div
                  key={s.server_id}
                  className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs shadow-2xs dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      s.healthy && s.enabled
                        ? "bg-emerald-500"
                        : !s.enabled
                        ? "bg-amber-400"
                        : "bg-rose-500"
                    }`}
                  />
                  <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                    {s.server_id}
                  </span>
                  <span className="font-mono text-zinc-400">:{s.port}</span>
                  {!s.enabled && (
                    <span className="rounded bg-zinc-100 px-1 py-0.2 text-[10px] text-zinc-500 dark:bg-zinc-800">
                      disabled
                    </span>
                  )}
                </div>
              ))
            ) : (
              <span className="text-xs text-zinc-400">No servers detected</span>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
