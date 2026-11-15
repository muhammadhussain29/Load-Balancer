import React from "react";
import { Activity, CheckCircle2, XCircle, Clock, Zap, Percent } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";

interface AnalyticsKpiGridProps {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  averageResponseTime: number;
  minResponseTime: number;
  maxResponseTime: number;
}

export function AnalyticsKpiGrid({
  totalRequests,
  successfulRequests,
  failedRequests,
  averageResponseTime,
  minResponseTime,
  maxResponseTime,
}: AnalyticsKpiGridProps) {
  const successRate =
    totalRequests > 0
      ? Number(((successfulRequests / totalRequests) * 100).toFixed(1))
      : 100;

  const failureRate =
    totalRequests > 0
      ? Number(((failedRequests / totalRequests) * 100).toFixed(1))
      : 0;

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
      {/* Total Requests */}
      <Card className="p-4">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 p-0 pb-1">
          <CardTitle className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Total Requests
          </CardTitle>
          <Activity className="h-4 w-4 text-blue-500" />
        </CardHeader>
        <CardContent className="p-0">
          <div className="text-xl font-bold font-mono text-zinc-900 dark:text-zinc-100">
            {totalRequests.toLocaleString()}
          </div>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
            Throughput volume
          </p>
        </CardContent>
      </Card>

      {/* Successful Requests */}
      <Card className="p-4">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 p-0 pb-1">
          <CardTitle className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Successful
          </CardTitle>
          <CheckCircle2 className="h-4 w-4 text-emerald-500" />
        </CardHeader>
        <CardContent className="p-0">
          <div className="text-xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
            {successfulRequests.toLocaleString()}
          </div>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
            2xx / 3xx responses
          </p>
        </CardContent>
      </Card>

      {/* Failed Requests */}
      <Card className="p-4">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 p-0 pb-1">
          <CardTitle className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Failed
          </CardTitle>
          <XCircle className="h-4 w-4 text-rose-500" />
        </CardHeader>
        <CardContent className="p-0">
          <div className="text-xl font-bold font-mono text-rose-600 dark:text-rose-400">
            {failedRequests.toLocaleString()}
          </div>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
            4xx / 5xx / timeouts
          </p>
        </CardContent>
      </Card>

      {/* Success Rate */}
      <Card className="p-4">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 p-0 pb-1">
          <CardTitle className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Success Rate
          </CardTitle>
          <Zap className="h-4 w-4 text-amber-500" />
        </CardHeader>
        <CardContent className="p-0">
          <div className="text-xl font-bold font-mono text-zinc-900 dark:text-zinc-100">
            {successRate}%
          </div>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
            SLA reliability
          </p>
        </CardContent>
      </Card>

      {/* Failure Rate */}
      <Card className="p-4">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 p-0 pb-1">
          <CardTitle className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Failure Rate
          </CardTitle>
          <Percent className="h-4 w-4 text-zinc-400" />
        </CardHeader>
        <CardContent className="p-0">
          <div className={`text-xl font-bold font-mono ${failureRate > 0 ? "text-rose-600 dark:text-rose-400" : "text-zinc-900 dark:text-zinc-100"}`}>
            {failureRate}%
          </div>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
            Error frequency
          </p>
        </CardContent>
      </Card>

      {/* Avg Response Time */}
      <Card className="p-4">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 p-0 pb-1">
          <CardTitle className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Avg Latency
          </CardTitle>
          <Clock className="h-4 w-4 text-indigo-500" />
        </CardHeader>
        <CardContent className="p-0">
          <div className="text-xl font-bold font-mono text-zinc-900 dark:text-zinc-100">
            {averageResponseTime.toFixed(1)} <span className="text-xs font-normal text-zinc-500">ms</span>
          </div>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
            Min: {minResponseTime.toFixed(0)}ms | Max: {maxResponseTime.toFixed(0)}ms
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
