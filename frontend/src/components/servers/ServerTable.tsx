import React from "react";
import { Server, Globe, Activity } from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/Skeleton";
import { ServerStatusBadge } from "./ServerStatusBadge";
import { ServerActions } from "./ServerActions";
import { ServerSimulationBadge } from "./ServerSimulationBadge";
import { BackendServer } from "@/types/server";

interface ServerTableProps {
  servers: BackendServer[];
  loading?: boolean;
  onEnable: (serverId: string) => Promise<void>;
  onDisable: (serverId: string) => Promise<void>;
  onDrain?: (serverId: string) => Promise<void>;
  onUndrain?: (serverId: string) => Promise<void>;
  onResetCircuit?: (serverId: string) => Promise<void>;
  onEdit?: (server: BackendServer) => void;
  onDelete?: (server: BackendServer) => void;
  onSimulate?: (server: BackendServer) => void;
}

export function ServerTable({
  servers,
  loading = false,
  onEnable,
  onDisable,
  onDrain,
  onUndrain,
  onResetCircuit,
  onEdit,
  onDelete,
  onSimulate,
}: ServerTableProps) {
  if (loading) {
    return (
      <Card>
        <CardHeader>
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-72" />
        </CardHeader>
        <CardContent className="space-y-3 p-6 pt-0">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="overflow-hidden">
      <CardHeader>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Server className="h-5 w-5 text-zinc-500" />
            <div>
              <CardTitle>Configured Backend Nodes</CardTitle>
              <CardDescription>
                Live health, administrative state, dynamic configuration, and performance metrics per server.
              </CardDescription>
            </div>
          </div>
          <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Total: {servers.length} Servers
          </span>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {servers.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-center text-zinc-500">
            <Server className="h-10 w-10 text-zinc-300 dark:text-zinc-700" />
            <p className="mt-3 text-sm font-semibold text-zinc-800 dark:text-zinc-200">
              No backend servers found
            </p>
            <p className="text-xs text-zinc-400 mt-1">
              Add a backend server using the &ldquo;Add Backend Server&rdquo; button above.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-200 bg-zinc-50/60 dark:border-zinc-800 dark:bg-zinc-900/40 text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
                  <th className="py-3.5 px-6">Server & Address</th>
                  <th className="py-3.5 px-3 text-center">Weight</th>
                  <th className="py-3.5 px-3 text-center">In-Flight</th>
                  <th className="py-3.5 px-4">Health</th>
                  <th className="py-3.5 px-4">Circuit Breaker</th>
                  <th className="py-3.5 px-3">Draining</th>
                  <th className="py-3.5 px-4">Admin Status</th>
                  <th className="py-3.5 px-4">Routing State</th>
                  <th className="py-3.5 px-3">Simulation</th>
                  <th className="py-3.5 px-4 text-right">Total Requests</th>
                  <th className="py-3.5 px-4 text-right">Success / Fail</th>
                  <th className="py-3.5 px-4 text-right">Avg Latency</th>
                  <th className="py-3.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-900">
                {servers.map((server) => {
                  const successRate =
                    server.total_requests > 0
                      ? Math.round(
                          (server.successful_requests / server.total_requests) * 100
                        )
                      : 100;

                  const inFlight = server.active_requests || 0;

                  return (
                    <tr
                      key={server.server_id}
                      className="hover:bg-zinc-50/50 dark:hover:bg-zinc-900/30 transition-colors"
                    >
                      {/* Server ID, Name & Host */}
                      <td className="py-4 px-6">
                        <div className="flex items-center gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-zinc-100 font-mono text-xs font-bold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                            {server.server_id.split("-")[1] || server.server_id.substring(0, 3)}
                          </div>
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                                {server.server_id}
                              </span>
                              {server.name && (
                                <span className="text-[11px] text-zinc-500 dark:text-zinc-400 font-normal">
                                  ({server.name})
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1 font-mono text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                              <Globe className="h-3 w-3" />
                              <span>
                                http://{server.host}:{server.port}
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Weight */}
                      <td className="py-4 px-3 text-center whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                          {server.weight ?? 1}x
                        </span>
                      </td>

                      {/* In-Flight Active Requests */}
                      <td className="py-4 px-3 text-center whitespace-nowrap">
                        {inFlight > 0 ? (
                          <span className="inline-flex items-center gap-1 font-mono font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded-full text-[11px]">
                            <Activity className="h-3 w-3 animate-pulse text-amber-500" />
                            {inFlight}
                          </span>
                        ) : (
                          <span className="font-mono text-zinc-400 text-xs">0</span>
                        )}
                      </td>

                      {/* Health Status */}
                      <td className="py-4 px-4 whitespace-nowrap">
                        <ServerStatusBadge type="health" healthy={server.healthy} />
                      </td>

                      {/* Circuit Breaker Status */}
                      <td className="py-4 px-4 whitespace-nowrap">
                        <ServerStatusBadge
                          type="circuit"
                          circuitState={server.circuit_breaker?.state}
                        />
                      </td>

                      {/* Draining Status */}
                      <td className="py-4 px-3 whitespace-nowrap">
                        <ServerStatusBadge
                          type="draining"
                          draining={server.draining}
                        />
                      </td>

                      {/* Enabled Status */}
                      <td className="py-4 px-4 whitespace-nowrap">
                        <ServerStatusBadge type="enabled" enabled={server.enabled} />
                      </td>

                      {/* Combined Routing State */}
                      <td className="py-4 px-4 whitespace-nowrap">
                        <ServerStatusBadge
                          type="routing"
                          healthy={server.healthy}
                          enabled={server.enabled}
                          circuitState={server.circuit_breaker?.state}
                          draining={server.draining}
                        />
                      </td>

                      {/* Simulation State */}
                      <td className="py-4 px-3 whitespace-nowrap">
                        <ServerSimulationBadge simulation={server.simulation} />
                      </td>

                      {/* Total Requests */}
                      <td className="py-4 px-4 text-right font-mono font-semibold text-zinc-800 dark:text-zinc-200">
                        {server.total_requests.toLocaleString()}
                      </td>

                      {/* Success / Fail Counters */}
                      <td className="py-4 px-4 text-right whitespace-nowrap font-mono text-[11px]">
                        <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                          {server.successful_requests.toLocaleString()}
                        </span>
                        <span className="text-zinc-400 mx-1">/</span>
                        <span
                          className={`font-medium ${
                            server.failed_requests > 0
                              ? "text-rose-600 dark:text-rose-400 font-bold"
                              : "text-zinc-400"
                          }`}
                        >
                          {server.failed_requests.toLocaleString()}
                        </span>
                        <span className="block text-[10px] text-zinc-400">
                          {successRate}% OK
                        </span>
                      </td>

                      {/* Average Latency */}
                      <td className="py-4 px-4 text-right font-mono font-medium text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                        {server.average_response_time} ms
                      </td>

                      {/* Administrative Actions */}
                      <td className="py-4 px-6 text-right whitespace-nowrap">
                        <div className="flex justify-end">
                          <ServerActions
                            server={server}
                            onEnable={onEnable}
                            onDisable={onDisable}
                            onDrain={onDrain}
                            onUndrain={onUndrain}
                            onResetCircuit={onResetCircuit}
                            onEdit={onEdit}
                            onDelete={onDelete}
                            onSimulate={onSimulate}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
