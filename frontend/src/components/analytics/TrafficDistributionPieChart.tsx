"use client";

import React from "react";
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
  Legend,
} from "recharts";
import { ServerDistribution } from "@/types/metrics";
import { CentralizedChartCard } from "./CentralizedChartCard";

interface TrafficDistributionPieChartProps {
  distribution: Record<string, ServerDistribution>;
  totalRequests: number;
}

// Consistent server color palette
const SERVER_COLORS: Record<string, string> = {
  "server-1": "#3b82f6", // Blue
  "server-2": "#10b981", // Emerald
  "server-3": "#8b5cf6", // Violet
  default: "#f59e0b",    // Amber
};

interface TooltipPayloadItem {
  name: string;
  value: number;
  payload: {
    name: string;
    value: number;
    percentage: number;
  };
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadItem[];
}

function CustomTooltip({ active, payload }: CustomTooltipProps) {
  if (active && payload && payload.length) {
    const data = payload[0];
    return (
      <div className="rounded-lg border border-zinc-200 bg-white/95 p-2.5 shadow-lg backdrop-blur-xs text-xs dark:border-zinc-800 dark:bg-zinc-900/95">
        <p className="font-semibold text-zinc-900 dark:text-zinc-100">{data.name}</p>
        <p className="text-zinc-600 dark:text-zinc-400 mt-0.5">
          Requests: <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100">{data.value}</span>
        </p>
        <p className="text-zinc-600 dark:text-zinc-400">
          Share: <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100">{data.payload.percentage}%</span>
        </p>
      </div>
    );
  }
  return null;
}

export function TrafficDistributionPieChart({
  distribution,
  totalRequests,
}: TrafficDistributionPieChartProps) {
  const chartData = Object.entries(distribution).map(([serverId, stat]) => ({
    name: serverId,
    value: stat.requests,
    percentage: stat.percentage,
  }));

  const isEmpty = totalRequests === 0 || chartData.every((d) => d.value === 0);

  return (
    <CentralizedChartCard
      title="Traffic Distribution"
      description="Workload distribution share across active backend servers"
      empty={isEmpty}
      emptyMessage="No traffic distributed yet. Send requests through the load balancer to view workload share."
    >
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={chartData}
            cx="50%"
            cy="50%"
            labelLine={false}
            outerRadius={85}
            dataKey="value"
            animationDuration={800}
          >
            {chartData.map((entry) => (
              <Cell
                key={`cell-${entry.name}`}
                fill={SERVER_COLORS[entry.name] || SERVER_COLORS.default}
                stroke="transparent"
              />
            ))}
          </Pie>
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
        </PieChart>
      </ResponsiveContainer>
    </CentralizedChartCard>
  );
}
