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
import { CentralizedChartCard } from "./CentralizedChartCard";

interface RequestStatusDonutChartProps {
  successful: number;
  failed: number;
  total: number;
}

const STATUS_COLORS: Record<string, string> = {
  Successful: "#10b981", // Emerald-500
  Failed: "#f43f5e",     // Rose-500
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
          Count: <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100">{data.value}</span>
        </p>
        <p className="text-zinc-600 dark:text-zinc-400">
          Share: <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100">{data.payload.percentage}%</span>
        </p>
      </div>
    );
  }
  return null;
}

export function RequestStatusDonutChart({
  successful,
  failed,
  total,
}: RequestStatusDonutChartProps) {
  const successPct = total > 0 ? Number(((successful / total) * 100).toFixed(1)) : 0;
  const failPct = total > 0 ? Number(((failed / total) * 100).toFixed(1)) : 0;

  const chartData = [
    { name: "Successful", value: successful, percentage: successPct },
    { name: "Failed", value: failed, percentage: failPct },
  ];

  const isEmpty = total === 0;

  return (
    <CentralizedChartCard
      title="Request Status Health"
      description="Ratio of successful versus failed HTTP requests"
      empty={isEmpty}
      emptyMessage="No requests recorded yet to calculate success and failure ratios."
      action={
        total > 0 && (
          <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
            {successPct}% Success
          </span>
        )
      }
    >
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={chartData}
            cx="50%"
            cy="50%"
            innerRadius={55}
            outerRadius={85}
            paddingAngle={4}
            dataKey="value"
            animationDuration={800}
          >
            {chartData.map((entry) => (
              <Cell
                key={`donut-cell-${entry.name}`}
                fill={STATUS_COLORS[entry.name]}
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
