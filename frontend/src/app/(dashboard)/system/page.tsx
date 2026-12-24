"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Settings2, RefreshCw, Database, HardDrive, Radio } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { ErrorNotice, PageHeader } from "@/components/shared/PageHeader";
import { systemService } from "@/lib/api/systemService";
import { getErrorMessage } from "@/lib/errors";
import type { SystemInfo } from "@/types/system";

/** camelCase / snake_case key → readable label. */
const label = (key: string) =>
  key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\bMs\b/i, "(ms)")
    .replace(/^./, (c) => c.toUpperCase());

const show = (value: unknown): string =>
  Array.isArray(value) ? value.join(", ") || "—" : typeof value === "object" && value !== null ? JSON.stringify(value) : String(value);

function SettingsCard({ title, description, values }: { title: string; description: string; values: Record<string, unknown> }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="pt-0">
        <dl className="divide-y divide-zinc-50 text-xs dark:divide-zinc-900">
          {Object.entries(values).map(([key, value]) => (
            <div key={key} className="flex justify-between gap-4 py-1.5">
              <dt className="text-zinc-500">{label(key)}</dt>
              <dd className="break-all text-right font-mono text-zinc-800 dark:text-zinc-200">{show(value)}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

export default function SystemPage() {
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setSystem(await systemService.getSystem());
      setError(null);
    } catch (err) {
      setError(getErrorMessage(err, "Could not load the system configuration"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Load the effective configuration on mount
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const { budget, ...retry } = system?.retry ?? { budget: {} };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<Settings2 className="h-6 w-6 text-zinc-500" />}
        title="System Configuration"
        description="The effective settings of this load balancer instance, read-only. They come from environment variables (see the README's configuration reference); runtime-editable settings (servers, algorithm, routing, rate limit) live on their own pages and are persisted in Postgres."
        actions={
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
        }
      />
      {error && <ErrorNotice message={error} onRetry={() => void load()} />}

      {!system ? (
        !error && (
          <div className="grid gap-4 md:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-40" />
            ))}
          </div>
        )
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardContent className="space-y-2 p-5 text-xs">
                <p className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  <Database className="h-4 w-4" /> Control-plane database
                </p>
                <Badge variant={system.persistence.state === "ready" ? "success" : system.persistence.enabled ? "warning" : "default"}>
                  {system.persistence.state}
                </Badge>
                <p className="text-zinc-500">Schema <span className="font-mono">{system.persistence.schema}</span></p>
                {system.persistence.last_error && <p className="text-rose-600">{system.persistence.last_error}</p>}
              </CardContent>
            </Card>
            <Card>
              <CardContent className="space-y-2 p-5 text-xs">
                <p className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  <HardDrive className="h-4 w-4" /> Request & health history
                </p>
                <Badge variant={system.history.enabled ? "success" : "default"}>{system.history.enabled ? "persisting" : "memory only"}</Badge>
                <p className="text-zinc-500">
                  Written {system.history.written.toLocaleString()} · queued {system.history.queued} · dropped {system.history.dropped}
                </p>
                <p className="text-zinc-500">
                  Retention: requests {system.history.retention_days.requests} d, health {system.history.retention_days.health} d, rollups {system.history.retention_days.metrics} d
                </p>
                {system.history.last_error && <p className="text-rose-600">{system.history.last_error}</p>}
              </CardContent>
            </Card>
            <Card>
              <CardContent className="space-y-2 p-5 text-xs">
                <p className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  <Radio className="h-4 w-4" /> Instance
                </p>
                <p className="font-mono text-zinc-700 dark:text-zinc-300">{system.instance_id}</p>
                <p className="text-zinc-500">
                  {system.node_env} · up {Math.floor(system.uptime_seconds / 60)} min · Redis {system.redis} · {system.servers} backends · {system.algorithm}
                </p>
                <p className="text-zinc-500">
                  Proxy port {system.listeners.proxy_port}
                  {system.listeners.admin_plane_separate ? ` · management port ${system.listeners.admin_port}` : " (management on the same port)"}
                </p>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <SettingsCard title="Proxy" description="Request handling limits and timeouts" values={system.proxy} />
            <SettingsCard title="Retries" description="Safe retries on another backend, with backoff and a retry budget" values={{ ...retry, ...Object.fromEntries(Object.entries(budget).map(([k, v]) => [`budget_${k}`, v])) }} />
            <SettingsCard title="Circuit breaker" description="Per-backend failure isolation" values={system.circuit_breaker} />
            <SettingsCard title="Health checks" description="Active probes against every backend" values={system.health_check} />
            <SettingsCard title="Load testing" description="Limits of the built-in load generator" values={system.load_test} />
            <SettingsCard title="Connections" description="Client and upstream socket settings" values={system.connection} />
          </div>
        </>
      )}
    </div>
  );
}
