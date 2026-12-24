"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { HeartPulse, RefreshCw, CheckCircle2, XCircle, Database } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState, ErrorNotice, PageHeader, inputClass } from "@/components/shared/PageHeader";
import { useServersData } from "@/hooks/useServersData";
import { systemService } from "@/lib/api/systemService";
import { getErrorMessage } from "@/lib/errors";
import type { HealthHistory, SystemInfo } from "@/types/system";

const time = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString() : "—");

export default function HealthPage() {
  const { servers, loading, error } = useServersData();
  const [serverFilter, setServerFilter] = useState("");
  const [history, setHistory] = useState<HealthHistory | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [system, setSystem] = useState<SystemInfo | null>(null);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      setHistory(await systemService.getHealthHistory(serverFilter || undefined, 200));
      setHistoryError(null);
    } catch (err) {
      setHistoryError(getErrorMessage(err, "Could not load health history"));
    } finally {
      setHistoryLoading(false);
    }
  }, [serverFilter]);

  // Reload the transition list whenever any server's health flips (pushed by the stream)
  const healthKey = useMemo(() => servers.map((s) => `${s.server_id}:${s.healthy}`).join("|"), [servers]);
  useEffect(() => {
    // Fetch from an external system when the filter or a health state changes
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadHistory();
  }, [loadHistory, healthKey]);

  useEffect(() => {
    systemService.getSystem().then(setSystem, () => {});
  }, []);

  const hc = system?.health_check;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<HeartPulse className="h-6 w-6 text-rose-500" />}
        title="Health Monitoring"
        description="Active health checks against every backend: latest probe, failure reasons, and every state transition. A server leaves rotation after the configured number of failed probes and returns after the configured number of successes."
        actions={
          <Button variant="outline" size="sm" onClick={() => void loadHistory()} disabled={historyLoading}>
            <RefreshCw className={`h-3.5 w-3.5 ${historyLoading ? "animate-spin" : ""}`} />
            Refresh history
          </Button>
        }
      />

      {hc && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {[
            ["Interval", `${hc.intervalMs} ms`],
            ["Timeout", `${hc.timeoutMs} ms`],
            ["Fall (to unhealthy)", `${hc.fall} probes`],
            ["Rise (to healthy)", `${hc.rise} probes`],
            ["Probe path", String(hc.path)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-950">
              <p className="text-[11px] uppercase tracking-wide text-zinc-400">{label}</p>
              <p className="mt-1 font-mono text-sm text-zinc-900 dark:text-zinc-100">{value}</p>
            </div>
          ))}
        </div>
      )}

      {error && <ErrorNotice message={error} />}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {loading
          ? [0, 1, 2].map((i) => <Skeleton key={i} className="h-40" />)
          : servers.map((s) => {
              const probe = s.health?.last_probe;
              return (
                <Card key={s.server_id}>
                  <CardContent className="space-y-3 p-5">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-mono text-sm font-semibold text-zinc-900 dark:text-zinc-100">{s.server_id}</p>
                        <p className="font-mono text-xs text-zinc-500">
                          {s.host}:{s.port}
                        </p>
                      </div>
                      <Badge variant={!s.enabled ? "default" : s.healthy ? "success" : "danger"}>
                        {s.healthy ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                        {!s.enabled ? "Disabled" : s.healthy ? "Healthy" : "Unhealthy"}
                      </Badge>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                      <dt className="text-zinc-500">Last probe</dt>
                      <dd className="text-right font-mono">
                        {probe ? `${probe.ok ? "ok" : "failed"} · ${probe.latency_ms ?? "—"} ms` : "not yet"}
                      </dd>
                      <dt className="text-zinc-500">Checked at</dt>
                      <dd className="text-right font-mono">{time(s.health?.last_check_at)}</dd>
                      <dt className="text-zinc-500">Streak</dt>
                      <dd className="text-right font-mono">
                        {s.health?.consecutive_failures
                          ? `${s.health.consecutive_failures} failed`
                          : `${s.health?.consecutive_successes ?? 0} ok`}
                      </dd>
                      <dt className="text-zinc-500">Avg response</dt>
                      <dd className="text-right font-mono">{s.average_response_time} ms</dd>
                      <dt className="text-zinc-500">Circuit</dt>
                      <dd className="text-right font-mono">{s.circuit_breaker?.state ?? "—"}</dd>
                    </dl>
                    {s.health?.last_failure && (
                      <p className="rounded-md bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                        Last failure {time(s.health.last_failure.at)}: {s.health.last_failure.reason ?? "unknown"}
                      </p>
                    )}
                  </CardContent>
                </Card>
              );
            })}
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <CardTitle className="text-base">Health transitions</CardTitle>
            <CardDescription className="flex items-center gap-1.5">
              <Database className="h-3 w-3" />
              {history?.source === "database"
                ? "Stored in Postgres (all replicas)"
                : "This instance only (no control-plane database)"}
            </CardDescription>
          </div>
          <select aria-label="Filter by server" value={serverFilter} onChange={(e) => setServerFilter(e.target.value)} className={inputClass}>
            <option value="">All servers</option>
            {servers.map((s) => (
              <option key={s.server_id} value={s.server_id}>
                {s.server_id}
              </option>
            ))}
          </select>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {historyError ? (
            <div className="p-4">
              <ErrorNotice message={historyError} onRetry={() => void loadHistory()} />
            </div>
          ) : historyLoading && !history ? (
            <div className="space-y-2 p-4">
              <Skeleton className="h-6" />
              <Skeleton className="h-6" />
            </div>
          ) : !history || history.items.length === 0 ? (
            <div className="p-4">
              <EmptyState title="No transitions recorded" description="Every change between healthy and unhealthy appears here with its reason." />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-100 text-zinc-500 dark:border-zinc-800">
                  <tr>
                    <th className="px-4 py-2 font-medium">Time</th>
                    <th className="px-4 py-2 font-medium">Server</th>
                    <th className="px-4 py-2 font-medium">New state</th>
                    <th className="px-4 py-2 font-medium">Reason</th>
                    <th className="px-4 py-2 font-medium">Probe latency</th>
                    <th className="px-4 py-2 font-medium">Instance</th>
                  </tr>
                </thead>
                <tbody>
                  {history.items.map((e, i) => (
                    <tr key={e.id ?? `${e.at}-${i}`} className="border-b border-zinc-50 last:border-0 dark:border-zinc-900">
                      <td className="px-4 py-2 font-mono">{new Date(e.at).toLocaleString()}</td>
                      <td className="px-4 py-2 font-mono">{e.server_id}</td>
                      <td className="px-4 py-2">
                        <Badge variant={e.healthy ? "success" : "danger"}>{e.healthy ? "Healthy" : "Unhealthy"}</Badge>
                      </td>
                      <td className="px-4 py-2 text-zinc-600 dark:text-zinc-300">{e.reason ?? (e.healthy ? "recovered" : "—")}</td>
                      <td className="px-4 py-2 font-mono">{e.latency_ms != null ? `${e.latency_ms} ms` : "—"}</td>
                      <td className="px-4 py-2 font-mono text-zinc-400">{e.instance}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
