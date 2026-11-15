"use client";

import React, { useState } from "react";
import {
  FlaskConical,
  RotateCcw,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Zap,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ServerSimulationBadge } from "./ServerSimulationBadge";
import { BackendServer, ServerSimulationConfig } from "@/types/server";

interface ServerSimulationSectionProps {
  servers: BackendServer[];
  onSetSimulation: (serverId: string, config: ServerSimulationConfig) => Promise<void>;
  onRestoreServer: (serverId: string) => Promise<void>;
  onResetAll: () => Promise<void>;
}

export function ServerSimulationSection({
  servers,
  onSetSimulation,
  onRestoreServer,
  onResetAll,
}: ServerSimulationSectionProps) {
  const [loadingServerId, setLoadingServerId] = useState<string | null>(null);
  const [customDelays, setCustomDelays] = useState<Record<string, string>>({});

  const DELAY_PRESETS = [0, 100, 500, 1000, 2000];

  const handlePresetClick = async (serverId: string, delay: number) => {
    try {
      setLoadingServerId(serverId);
      const server = servers.find((s) => s.server_id === serverId);
      const isFailed = server?.simulation?.failed || false;
      await onSetSimulation(serverId, { delay, failed: isFailed });
    } finally {
      setLoadingServerId(null);
    }
  };

  const handleCustomDelaySubmit = async (serverId: string) => {
    const raw = customDelays[serverId];
    const delay = parseInt(raw, 10);
    if (isNaN(delay) || delay < 0 || delay > 30000) return;

    try {
      setLoadingServerId(serverId);
      const server = servers.find((s) => s.server_id === serverId);
      const isFailed = server?.simulation?.failed || false;
      await onSetSimulation(serverId, { delay, failed: isFailed });
    } finally {
      setLoadingServerId(null);
    }
  };

  const handleToggleFailure = async (server: BackendServer) => {
    const willFail = !(server.simulation?.failed || false);
    try {
      setLoadingServerId(server.server_id);
      if (willFail) {
        await onSetSimulation(server.server_id, {
          failed: true,
          failure_status: 500,
        });
      } else {
        await onRestoreServer(server.server_id);
      }
    } finally {
      setLoadingServerId(null);
    }
  };

  return (
    <Card className="border-indigo-200/60 dark:border-indigo-900/40 bg-gradient-to-b from-indigo-50/30 to-transparent dark:from-indigo-950/20">
      <CardHeader>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-100 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
              <FlaskConical className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-base">
                Backend Behavior & Fault Simulation
              </CardTitle>
              <CardDescription>
                Simulate latency conditions, induce node failures, and test automatic failover & recovery.
              </CardDescription>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={onResetAll}
            className="text-xs self-start sm:self-auto border-indigo-200 dark:border-indigo-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/40"
          >
            <RotateCcw className="h-3.5 w-3.5 mr-1" />
            <span>Reset All to Normal</span>
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Quick Testing Benchmark Banner */}
        <div className="flex items-start gap-2.5 rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 text-xs text-indigo-900 dark:border-indigo-900/50 dark:bg-indigo-950/30 dark:text-indigo-300">
          <Zap className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400 mt-0.5" />
          <div className="space-y-0.5">
            <span className="font-semibold">Performance Testing Recommendation:</span>
            <p className="text-indigo-700 dark:text-indigo-300">
              Set <strong>Server 1 = 100ms</strong>, <strong>Server 2 = 500ms</strong>, and <strong>Server 3 = 1000ms</strong>. Send requests to verify measured latency in <strong>/requests</strong> and <strong>/analytics</strong>. Induce failure on one server to observe heartbeat failover in real-time.
            </p>
          </div>
        </div>

        {/* Server Cards Grid */}
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {servers.map((server) => {
            const isCurrentLoading = loadingServerId === server.server_id;
            const currentDelay = server.simulation?.delay || 0;
            const isFailed = server.simulation?.failed || false;

            return (
              <div
                key={server.server_id}
                className={`rounded-xl border p-4 transition-all ${
                  isFailed
                    ? "border-rose-300 bg-rose-50/40 dark:border-rose-900/60 dark:bg-rose-950/20"
                    : currentDelay > 0
                    ? "border-amber-300 bg-amber-50/30 dark:border-amber-900/60 dark:bg-amber-950/20"
                    : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
                }`}
              >
                {/* Node Header */}
                <div className="flex items-center justify-between border-b border-zinc-100 pb-2.5 mb-3 dark:border-zinc-800">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                        {server.server_id}
                      </span>
                      {server.name && (
                        <span className="text-[11px] text-zinc-500 font-normal">
                          ({server.name})
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-zinc-400">
                      Port: {server.port}
                    </span>
                  </div>
                  <ServerSimulationBadge simulation={server.simulation} />
                </div>

                {/* Delay Controls */}
                <div className="space-y-2 mb-4">
                  <div className="flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    <span className="flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-zinc-400" />
                      Artificial Delay:
                    </span>
                    <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                      {currentDelay}ms
                    </span>
                  </div>

                  {/* Delay Presets */}
                  <div className="flex flex-wrap gap-1.5">
                    {DELAY_PRESETS.map((preset) => {
                      const isSelected = currentDelay === preset;
                      return (
                        <button
                          key={preset}
                          onClick={() => handlePresetClick(server.server_id, preset)}
                          disabled={isCurrentLoading}
                          className={`rounded px-2 py-1 text-[11px] font-mono transition-colors ${
                            isSelected
                              ? "bg-indigo-600 text-white font-bold shadow-xs"
                              : "bg-zinc-100 hover:bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                          }`}
                        >
                          {preset === 0 ? "0ms (Off)" : `${preset}ms`}
                        </button>
                      );
                    })}
                  </div>

                  {/* Custom delay input */}
                  <div className="flex items-center gap-1.5 pt-1">
                    <input
                      type="number"
                      min={0}
                      max={30000}
                      step={50}
                      placeholder="Custom ms"
                      value={customDelays[server.server_id] ?? ""}
                      onChange={(e) =>
                        setCustomDelays({
                          ...customDelays,
                          [server.server_id]: e.target.value,
                        })
                      }
                      className="w-full rounded border border-zinc-200 bg-white px-2 py-1 text-xs font-mono text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleCustomDelaySubmit(server.server_id)}
                      disabled={isCurrentLoading || !customDelays[server.server_id]}
                      className="text-xs px-2.5 py-1 shrink-0"
                    >
                      Set
                    </Button>
                  </div>
                </div>

                {/* Failure Simulation Action */}
                <div className="border-t border-zinc-100 pt-3 dark:border-zinc-800">
                  {isFailed ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5 text-xs text-rose-600 dark:text-rose-400 font-medium">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>Failing with HTTP 500 error</span>
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => handleToggleFailure(server)}
                        disabled={isCurrentLoading}
                        className="w-full text-xs bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-700 dark:hover:bg-emerald-600"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                        Restore Server to Normal
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleToggleFailure(server)}
                      disabled={isCurrentLoading}
                      className="w-full text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 border-rose-200 dark:border-rose-900"
                    >
                      <AlertTriangle className="h-3.5 w-3.5 mr-1" />
                      Simulate Server Failure (500)
                    </Button>
                  )}
                </div>

                {/* Routing status pill */}
                <div className="mt-3 flex items-center justify-between text-[11px] text-zinc-400 pt-2 border-t border-zinc-50 dark:border-zinc-800/50">
                  <span>Routing status:</span>
                  {server.healthy && server.enabled ? (
                    <span className="font-medium text-emerald-600 dark:text-emerald-400">
                      In Rotation
                    </span>
                  ) : (
                    <span className="font-medium text-rose-600 dark:text-rose-400">
                      Excluded from Rotation
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
