"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ResponsiveContainer, ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from "recharts";
import { CentralizedChartCard } from "./CentralizedChartCard";
import { systemService } from "@/lib/api/systemService";
import { getErrorMessage } from "@/lib/errors";
import type { TrafficHistory } from "@/types/system";

const RANGES = [
  { label: "1 h", minutes: 60 },
  { label: "6 h", minutes: 360 },
  { label: "24 h", minutes: 1440 },
  { label: "7 d", minutes: 10080 },
];

/**
 * Traffic over time from the Postgres per-minute rollups (all replicas, survives
 * restarts), unlike the live charts above, which cover this instance's recent window.
 */
export function StoredTrafficHistoryCard() {
  const [minutes, setMinutes] = useState(60);
  const [data, setData] = useState<TrafficHistory | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await systemService.getTrafficHistory(minutes));
      setError(null);
    } catch (err) {
      setError(getErrorMessage(err, "Stored history unavailable"));
    }
  }, [minutes]);

  useEffect(() => {
    // Fetch on mount, on range change and every minute (rollups are per minute)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = setInterval(load, 60000);
    return () => clearInterval(timer);
  }, [load]);

  const hourly = data?.bucket === "1 hour";
  const points = (data?.points ?? []).map((p) => ({
    ...p,
    label: new Date(p.at).toLocaleString([], hourly ? { month: "short", day: "numeric", hour: "2-digit" } : { hour: "2-digit", minute: "2-digit" }),
    client_requests: p.requests - p.load_test_requests,
  }));

  return (
    <CentralizedChartCard
      title="Stored traffic history"
      description={
        error
          ? error
          : `Per-${hourly ? "hour" : "minute"} totals from Postgres across every replica; load-test traffic shown separately.`
      }
      empty={!error && points.length === 0}
      emptyMessage="No traffic stored for this period yet."
      action={
        <div className="flex gap-1" role="group" aria-label="History range">
          {RANGES.map((r) => (
            <button
              key={r.minutes}
              type="button"
              onClick={() => setMinutes(r.minutes)}
              aria-pressed={minutes === r.minutes}
              className={`rounded-md px-2 py-1 text-[11px] font-medium ${minutes === r.minutes ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"}`}
            >
              {r.label}
            </button>
          ))}
        </div>
      }
    >
      {error ? (
        <div className="flex h-72 items-center justify-center text-xs text-zinc-500">{error}</div>
      ) : (
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e4e4e7" strokeOpacity={0.6} vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 10 }} minTickGap={24} />
              <YAxis yAxisId="req" tick={{ fontSize: 10 }} allowDecimals={false} />
              <YAxis yAxisId="ms" orientation="right" tick={{ fontSize: 10 }} unit=" ms" />
              <Tooltip contentStyle={{ fontSize: 11 }} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Area yAxisId="req" type="monotone" dataKey="client_requests" name="Client requests" stackId="r" stroke="#6366f1" fill="#6366f1" fillOpacity={0.25} />
              <Area yAxisId="req" type="monotone" dataKey="load_test_requests" name="Load-test requests" stackId="r" stroke="#a1a1aa" fill="#a1a1aa" fillOpacity={0.2} />
              <Line yAxisId="req" type="monotone" dataKey="errors" name="Errors" stroke="#e11d48" dot={false} strokeWidth={1.5} />
              <Line yAxisId="ms" type="monotone" dataKey="avg_latency_ms" name="Avg latency" stroke="#f59e0b" dot={false} strokeWidth={1.5} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </CentralizedChartCard>
  );
}
