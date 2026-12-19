"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Ban,
  Database,
  Gauge,
  RefreshCw,
  Save,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { LiveTickerCard } from "@/components/traffic/LiveTickerCard";
import { useToast } from "@/components/ui/Toast";
import { clusterService } from "@/lib/api/clusterService";
import { dashboardService } from "@/lib/api/dashboardService";
import { getErrorMessage } from "@/lib/errors";
import type { ClusterEvent, ClusterInfo, RateLimitStatus } from "@/types/cluster";
import type { LoadBalancerOverview } from "@/types/dashboard";

const POLL_MS = 3000;

const SEVERITY_BADGE: Record<ClusterEvent["severity"], BadgeVariant> = {
  info: "default",
  success: "success",
  warning: "warning",
  error: "danger",
};

const EVENT_FILTERS = [
  { label: "All", value: "" },
  { label: "Servers", value: "server" },
  { label: "Circuits", value: "circuit" },
  { label: "Admin", value: "admin" },
  { label: "Policy", value: "ratelimit" },
];

function redisBadge(status?: ClusterInfo["redis"]): { text: string; variant: BadgeVariant } {
  if (status === "up") return { text: "Redis connected", variant: "success" };
  if (status === "down") return { text: "Redis unreachable", variant: "danger" };
  return { text: "Redis disabled", variant: "outline" };
}

export default function TrafficControlPage() {
  const { toast } = useToast();
  const [cluster, setCluster] = useState<ClusterInfo | null>(null);
  const [rateLimit, setRateLimit] = useState<RateLimitStatus | null>(null);
  const [overview, setOverview] = useState<LoadBalancerOverview | null>(null);
  const [events, setEvents] = useState<ClusterEvent[]>([]);
  const [eventFilter, setEventFilter] = useState("");
  const [loading, setLoading] = useState(true);

  // Policy form (initialised from the server once, then edited locally)
  const [form, setForm] = useState<{ enabled: boolean; capacity: string; refill: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [c, rl, ov, ev] = await Promise.all([
        clusterService.getCluster(),
        clusterService.getRateLimit(),
        dashboardService.getOverview(),
        clusterService.getEvents(40, eventFilter || undefined),
      ]);
      setCluster(c);
      setRateLimit(rl);
      setOverview(ov);
      setEvents(ev);
      setForm(
        (prev) =>
          prev ?? { enabled: rl.enabled, capacity: String(rl.capacity), refill: String(rl.refillPerSecond) }
      );
    } catch {
      // Keep the last good data; the header shows connectivity status
    } finally {
      setLoading(false);
    }
  }, [eventFilter]);

  useEffect(() => {
    const first = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refresh]);

  const savePolicy = async () => {
    if (!form) return;
    setSaving(true);
    try {
      const updated = await clusterService.updateRateLimit({
        enabled: form.enabled,
        capacity: Number(form.capacity),
        refillPerSecond: Number(form.refill),
      });
      setRateLimit(updated);
      toast({
        type: "success",
        title: "Rate limit policy saved",
        message: `Burst ${updated.capacity}, ${updated.refillPerSecond} req/s per client, applied cluster-wide.`,
      });
      void refresh();
    } catch (err) {
      toast({ type: "error", title: "Could not save policy", message: getErrorMessage(err, "Request failed") });
    } finally {
      setSaving(false);
    }
  };

  const cache = overview?.cache;
  const redis = redisBadge(cluster?.redis);
  const dirty =
    form &&
    rateLimit &&
    (form.enabled !== rateLimit.enabled ||
      Number(form.capacity) !== rateLimit.capacity ||
      Number(form.refill) !== rateLimit.refillPerSecond);

  return (
    <div className="space-y-6">
      {/* Page header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            Traffic Control
          </h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Client rate limiting, response caching and the cluster event feed, shared through Redis.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={redis.variant}>{redis.text}</Badge>
          {cluster && <Badge variant="outline">Instance {cluster.instance_id}</Badge>}
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          title="Cache Hit Rate"
          value={`${cache?.hit_rate ?? 0}%`}
          description={`${cache?.hits ?? 0} hits · ${cache?.misses ?? 0} misses`}
          icon={<Zap className="h-4 w-4" />}
          iconColor="text-emerald-600 dark:text-emerald-400"
          iconBg="bg-emerald-50 dark:bg-emerald-950/60"
          loading={loading}
        />
        <KpiCard
          title="Cache Bypass"
          value={(cache?.bypass ?? 0).toLocaleString()}
          description="Served without cache (Redis down)"
          icon={<Database className="h-4 w-4" />}
          iconColor="text-sky-600 dark:text-sky-400"
          iconBg="bg-sky-50 dark:bg-sky-950/60"
          badgeText={(cache?.bypass ?? 0) > 0 ? "Degraded" : undefined}
          badgeVariant="warning"
          loading={loading}
        />
        <KpiCard
          title="Rate Limited"
          value={(overview?.rate_limited_requests ?? 0).toLocaleString()}
          description="Requests rejected with 429"
          icon={<Ban className="h-4 w-4" />}
          iconColor="text-rose-600 dark:text-rose-400"
          iconBg="bg-rose-50 dark:bg-rose-950/60"
          badgeText={(overview?.rate_limited_requests ?? 0) > 0 ? "Throttling" : "None"}
          badgeVariant={(overview?.rate_limited_requests ?? 0) > 0 ? "danger" : "default"}
          loading={loading}
        />
        <KpiCard
          title="Limiter Backend"
          value={rateLimit?.backend === "redis" ? "Redis" : "Memory"}
          description={
            rateLimit?.backend === "redis" ? "Shared across all replicas" : "Per-instance fallback"
          }
          icon={<Gauge className="h-4 w-4" />}
          iconColor="text-indigo-600 dark:text-indigo-400"
          iconBg="bg-indigo-50 dark:bg-indigo-950/60"
          badgeText={rateLimit?.backend === "redis" ? "Shared" : "Local"}
          badgeVariant={rateLimit?.backend === "redis" ? "success" : "warning"}
          loading={loading}
        />
      </div>

      {/* Live streams: WebSocket demo through the LB + open long-lived connections */}
      <LiveTickerCard />
      {overview?.streams && (
        <p className="-mt-3 text-xs text-zinc-500 dark:text-zinc-400">
          Open long-lived connections on this load balancer: {overview.streams.active.websocket} WebSocket,{" "}
          {overview.streams.active.sse} SSE ({overview.streams.total.websocket + overview.streams.total.sse} since start).
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        {/* Rate limit policy */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="h-4 w-4" /> Rate Limit Policy
            </CardTitle>
            <CardDescription>
              Token bucket per client IP. Changes apply to every load-balancer replica.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {form ? (
              <>
                <label className="flex items-center justify-between gap-4">
                  <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                    Enforce rate limiting
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.enabled}
                    onClick={() => setForm({ ...form, enabled: !form.enabled })}
                    className={`relative h-6 w-11 rounded-full transition-colors ${
                      form.enabled ? "bg-emerald-500" : "bg-zinc-300 dark:bg-zinc-700"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                        form.enabled ? "translate-x-5" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </label>

                <div className="grid grid-cols-2 gap-4">
                  <label className="space-y-1.5">
                    <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                      Burst capacity
                    </span>
                    <input
                      type="number"
                      min={1}
                      value={form.capacity}
                      onChange={(e) => setForm({ ...form, capacity: e.target.value })}
                      className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 text-sm dark:border-zinc-800 dark:bg-zinc-900"
                    />
                  </label>
                  <label className="space-y-1.5">
                    <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                      Refill (req/s)
                    </span>
                    <input
                      type="number"
                      min={0.1}
                      step={0.1}
                      value={form.refill}
                      onChange={(e) => setForm({ ...form, refill: e.target.value })}
                      className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 text-sm dark:border-zinc-800 dark:bg-zinc-900"
                    />
                  </label>
                </div>

                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  A client may send {form.capacity || "?"} requests at once, then {form.refill || "?"} per
                  second. Load tests started from this dashboard are exempt.
                </p>

                <Button onClick={() => void savePolicy()} isLoading={saving} disabled={!dirty} className="w-full">
                  <Save className="h-4 w-4" /> Save policy
                </Button>

                {rateLimit && (
                  <dl className="grid grid-cols-2 gap-3 border-t border-zinc-100 pt-4 text-sm dark:border-zinc-900">
                    <div>
                      <dt className="text-xs text-zinc-500">Allowed (this instance)</dt>
                      <dd className="font-semibold tabular-nums">{rateLimit.stats.allowed.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-zinc-500">Rejected (this instance)</dt>
                      <dd className="font-semibold tabular-nums">{rateLimit.stats.rejected.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-zinc-500">Redis checks</dt>
                      <dd className="font-semibold tabular-nums">{rateLimit.stats.redisChecks.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-zinc-500">Memory fallbacks</dt>
                      <dd className="font-semibold tabular-nums">{rateLimit.stats.memoryChecks.toLocaleString()}</dd>
                    </div>
                  </dl>
                )}
              </>
            ) : (
              <p className="text-sm text-zinc-500">Loading policy…</p>
            )}
          </CardContent>
        </Card>

        {/* Event feed */}
        <Card className="lg:col-span-3">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1.5">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Activity className="h-4 w-4" /> Cluster Events
                </CardTitle>
                <CardDescription>
                  Health, circuit-breaker and admin events from every replica (Redis pub/sub).
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-1">
                {EVENT_FILTERS.map((f) => (
                  <button
                    key={f.label}
                    type="button"
                    onClick={() => setEventFilter(f.value)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      eventFilter === f.value
                        ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                        : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {events.length === 0 ? (
              <p className="p-6 text-sm text-zinc-500">No events yet.</p>
            ) : (
              <ul className="max-h-[460px] divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-900">
                {events.map((e) => (
                  <li key={e.id} className="flex items-start gap-3 px-6 py-3">
                    <Badge variant={SEVERITY_BADGE[e.severity]} className="mt-0.5 shrink-0">
                      {e.type}
                    </Badge>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-zinc-800 dark:text-zinc-200">{e.message}</p>
                      <p className="text-xs text-zinc-500">
                        {new Date(e.timestamp).toLocaleTimeString()} · {e.instance}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
