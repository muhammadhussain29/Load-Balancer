"use client";

import { formatBucketTime } from "@/lib/format";
import React from "react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import { TimeSeriesBucket } from "@/types/metrics";
import { CentralizedChartCard } from "./CentralizedChartCard";

interface ThroughputAreaChartProps {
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
                {item.value} reqs
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return null;
}

export function ThroughputAreaChart({
  timeSeries,
}: ThroughputAreaChartProps) {
  const chartData = timeSeries.map((bucket) => ({
    time: formatBucketTime(bucket.bucket_time, bucket.time_label),
    "Total Requests": bucket.total_requests,
    "Successful Requests": bucket.successful_requests,
    "Failed Requests": bucket.failed_requests,
  }));

  const isEmpty = chartData.length === 0;

  return (
    <CentralizedChartCard
      title="Request Volume & Throughput (Time Series)"
      description="Chronological request volume across aggregated in-memory time intervals"
      empty={isEmpty}
      emptyMessage="No time-bucketed requests available yet. Send requests through the load balancer to view volume trends."
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={chartData}
          margin={{ top: 15, right: 15, left: -10, bottom: 5 }}
        >
          <defs>
            <linearGradient id="colorTotal" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.4} />
              <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.0} />
            </linearGradient>
            <linearGradient id="colorSuccess" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#10b981" stopOpacity={0.4} />
              <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
            </linearGradient>
          </defs>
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
          <Area
            type="monotone"
            dataKey="Total Requests"
            stroke="#3b82f6"
            strokeWidth={2}
            fillOpacity={1}
            fill="url(#colorTotal)"
          />
          <Area
            type="monotone"
            dataKey="Successful Requests"
            stroke="#10b981"
            strokeWidth={2}
            fillOpacity={1}
            fill="url(#colorSuccess)"
          />
        </AreaChart>
      </ResponsiveContainer>
    </CentralizedChartCard>
  );
}
