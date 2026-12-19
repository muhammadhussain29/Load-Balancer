"use client";

import { formatBucketTime } from "@/lib/format";
import React from "react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import { TimeSeriesBucket } from "@/types/metrics";
import { CentralizedChartCard } from "./CentralizedChartCard";

interface LatencyTrendLineChartProps {
  timeSeries: TimeSeriesBucket[];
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
        <p className="font-mono text-zinc-500 dark:text-zinc-400 mb-1">{label}</p>
        <div className="space-y-1">
          {payload.map((item, index) => (
            <div key={index} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: item.color }}
                />
                {item.name}:
              </span>
              <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100">
                {Number(item.value).toFixed(2)} ms
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return null;
}

export function LatencyTrendLineChart({
  timeSeries,
}: LatencyTrendLineChartProps) {
  const chartData = timeSeries.map((bucket) => ({
    time: formatBucketTime(bucket.bucket_time, bucket.time_label),
    "Avg Response Time": bucket.average_response_time,
    "Max Response Time": bucket.max_response_time,
    "Min Response Time": bucket.min_response_time,
  }));

  const isEmpty = chartData.length === 0;

  return (
    <CentralizedChartCard
      title="Latency Trend (Time Series)"
      description="Chronological response time variations across in-memory time buckets"
      empty={isEmpty}
      emptyMessage="No historical time-series data yet. Send requests across multiple intervals to view latency trends."
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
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
            dataKey="time"
            stroke="#888888"
            fontSize={11}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            stroke="#888888"
            fontSize={12}
            tickLine={false}
            axisLine={false}
            unit="ms"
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
          <Line
            type="monotone"
            dataKey="Avg Response Time"
            stroke="#6366f1"
            strokeWidth={2.5}
            dot={{ r: 3, fill: "#6366f1" }}
            activeDot={{ r: 5 }}
          />
          <Line
            type="monotone"
            dataKey="Max Response Time"
            stroke="#f59e0b"
            strokeWidth={1.5}
            strokeDasharray="4 4"
            dot={{ r: 2, fill: "#f59e0b" }}
          />
        </LineChart>
      </ResponsiveContainer>
    </CentralizedChartCard>
  );
}
