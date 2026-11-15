"use client";

import React from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import { ServerMetricDetail } from "@/types/metrics";
import { CentralizedChartCard } from "./CentralizedChartCard";

interface ServerWorkloadBarChartProps {
  perServerMetrics: Record<string, ServerMetricDetail>;
}

interface TooltipItem {
  name: string;
  value: number;
  color: string;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: TooltipItem[];
  label?: string;
}

function CustomTooltip({ active, payload, label }: CustomTooltipProps) {
  if (active && payload && payload.length) {
    return (
      <div className="rounded-lg border border-zinc-200 bg-white/95 p-3 shadow-lg backdrop-blur-xs text-xs dark:border-zinc-800 dark:bg-zinc-900/95">
        <p className="font-bold text-zinc-900 dark:text-zinc-100 mb-1.5">{label}</p>
        <div className="space-y-1">
          {payload.map((item, index) => (
            <div key={index} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
                <span
                  className="h-2.5 w-2.5 rounded-xs"
                  style={{ backgroundColor: item.color }}
                />
                {item.name}:
              </span>
              <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100">
                {item.value}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return null;
}

export function ServerWorkloadBarChart({
  perServerMetrics,
}: ServerWorkloadBarChartProps) {
  const chartData = Object.entries(perServerMetrics).map(([serverId, stats]) => ({
    server: serverId,
    Total: stats.total_requests,
    Successful: stats.successful_requests,
    Failed: stats.failed_requests,
  }));

  const isEmpty = chartData.every((d) => d.Total === 0);

  return (
    <CentralizedChartCard
      title="Server Workload Comparison"
      description="Total, successful, and failed requests processed per backend instance"
      empty={isEmpty}
      emptyMessage="No backend workload recorded yet. Dispatch requests to populate server traffic metrics."
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={chartData}
          margin={{ top: 15, right: 15, left: -10, bottom: 5 }}
        >
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="#888888"
            opacity={0.15}
            vertical={false}
          />
          <XAxis
            dataKey="server"
            stroke="#888888"
            fontSize={12}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            stroke="#888888"
            fontSize={12}
            tickLine={false}
            axisLine={false}
            allowDecimals={false}
          />
          <Tooltip content={<CustomTooltip />} />
          <Legend
            verticalAlign="bottom"
            height={36}
            formatter={(value: string) => (
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                {value}
              </span>
            )}
          />
          <Bar dataKey="Total" fill="#3b82f6" radius={[4, 4, 0, 0]} maxBarSize={36} />
          <Bar dataKey="Successful" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={36} />
          <Bar dataKey="Failed" fill="#f43f5e" radius={[4, 4, 0, 0]} maxBarSize={36} />
        </BarChart>
      </ResponsiveContainer>
    </CentralizedChartCard>
  );
}
