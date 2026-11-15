import React from "react";
import { Server, CheckCircle2, XCircle, Clock } from "lucide-react";
import { ServerMetricDetail, ServerDistribution } from "@/types/metrics";

interface ServerComparisonTableProps {
  distribution: Record<string, ServerDistribution>;
  perServerMetrics: Record<string, ServerMetricDetail>;
  totalRequests: number;
}

export function ServerComparisonTable({
  distribution,
  perServerMetrics,
  totalRequests,
}: ServerComparisonTableProps) {
  const serverIds = Object.keys(perServerMetrics);

  if (serverIds.length === 0 || totalRequests === 0) {
    return null;
  }

  return (
    <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
      <div className="border-b border-zinc-200 bg-zinc-50/50 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-950/40">
        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          Server Performance & Workload Comparison
        </h3>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Side-by-side analysis of traffic distribution, reliability, and round-trip latencies.
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-zinc-200 bg-zinc-50/75 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/50 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-3 font-semibold">Backend Instance</th>
              <th className="px-4 py-3 font-semibold">Total Requests</th>
              <th className="px-4 py-3 font-semibold">Traffic Share</th>
              <th className="px-4 py-3 font-semibold">Successful</th>
              <th className="px-4 py-3 font-semibold">Failed</th>
              <th className="px-4 py-3 font-semibold">Success Rate</th>
              <th className="px-4 py-3 font-semibold">Avg Latency</th>
              <th className="px-4 py-3 font-semibold">Min / Max</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
            {serverIds.map((serverId) => {
              const metrics = perServerMetrics[serverId];
              const dist = distribution[serverId] || { requests: 0, percentage: 0 };
              const successRate =
                metrics.total_requests > 0
                  ? Number(((metrics.successful_requests / metrics.total_requests) * 100).toFixed(1))
                  : 100;

              return (
                <tr
                  key={serverId}
                  className="hover:bg-zinc-50/80 dark:hover:bg-zinc-800/50 transition-colors"
                >
                  {/* Instance */}
                  <td className="px-4 py-3 font-medium whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-zinc-100">
                      <Server className="h-3.5 w-3.5 text-blue-500" />
                      {serverId}
                    </span>
                  </td>

                  {/* Total Requests */}
                  <td className="px-4 py-3 font-mono font-bold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                    {metrics.total_requests.toLocaleString()}
                  </td>

                  {/* Traffic Share */}
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <div className="h-2 w-16 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                        <div
                          className="h-full rounded-full bg-blue-500"
                          style={{ width: `${dist.percentage}%` }}
                        />
                      </div>
                      <span className="font-mono text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                        {dist.percentage}%
                      </span>
                    </div>
                  </td>

                  {/* Successful */}
                  <td className="px-4 py-3 font-mono text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="h-3 w-3" />
                      {metrics.successful_requests.toLocaleString()}
                    </span>
                  </td>

                  {/* Failed */}
                  <td className="px-4 py-3 font-mono text-rose-600 dark:text-rose-400 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                      <XCircle className="h-3 w-3" />
                      {metrics.failed_requests.toLocaleString()}
                    </span>
                  </td>

                  {/* Success Rate */}
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        successRate >= 99
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400"
                          : successRate >= 90
                          ? "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400"
                          : "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400"
                      }`}
                    >
                      {successRate}%
                    </span>
                  </td>

                  {/* Avg Latency */}
                  <td className="px-4 py-3 font-mono text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3 text-zinc-400" />
                      {metrics.average_response_time.toFixed(2)} ms
                    </span>
                  </td>

                  {/* Min / Max */}
                  <td className="px-4 py-3 font-mono text-zinc-500 dark:text-zinc-400 whitespace-nowrap text-[11px]">
                    {metrics.min_response_time.toFixed(1)}ms / {metrics.max_response_time.toFixed(1)}ms
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
