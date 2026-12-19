"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Database, RefreshCw, ScrollText } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { auditService } from "@/lib/api/auditService";
import { getErrorMessage } from "@/lib/errors";
import { useLiveTopic } from "@/lib/live/LiveStreamProvider";
import type { AuditChange, AuditEntity, AuditEntry, AuditOutcome } from "@/types/audit";

const OUTCOME_BADGE: Record<AuditOutcome, BadgeVariant> = {
  success: "success",
  failed: "warning",
  denied: "danger",
};

const OUTCOMES: { label: string; value: AuditOutcome | "" }[] = [
  { label: "All", value: "" },
  { label: "Success", value: "success" },
  { label: "Failed", value: "failed" },
  { label: "Denied", value: "denied" },
];

const ENTITIES: { label: string; value: AuditEntity | "" }[] = [
  { label: "Any change", value: "" },
  { label: "Servers", value: "server" },
  { label: "Groups", value: "group" },
  { label: "Rules", value: "rule" },
  { label: "Settings", value: "setting" },
];

/** Short human description of what a request did, from its route pattern. */
function describe(entry: AuditEntry): string {
  const route = (entry.route ?? entry.path).replace("/api/dashboard", "");
  return `${entry.method} ${route}`;
}

/** Fields whose values differ between before and after (for upserts). */
function changedFields(change: AuditChange): string[] {
  if (!change.before || !change.after) return [];
  const keys = new Set([...Object.keys(change.before), ...Object.keys(change.after)]);
  return [...keys].filter((k) => JSON.stringify(change.before?.[k]) !== JSON.stringify(change.after?.[k]));
}

function ChangeDetail({ change }: { change: AuditChange }) {
  const fields = changedFields(change);
  const label =
    change.op === "delete" ? "deleted" : change.before ? `updated ${fields.join(", ") || "(no field changes)"}` : "created";
  return (
    <div className="rounded-lg border border-zinc-100 p-3 dark:border-zinc-800">
      <p className="mb-2 text-xs text-zinc-600 dark:text-zinc-300">
        <span className="font-mono font-semibold">
          {change.entity} {change.id}
        </span>{" "}
        {label}
      </p>
      {change.op !== "delete" && change.before && fields.length > 0 ? (
        <table className="text-left font-mono text-[11px]">
          <tbody>
            {fields.map((f) => (
              <tr key={f} className="align-top">
                <td className="py-0.5 pr-6 text-zinc-500">{f}</td>
                <td className="py-0.5 pr-6 text-rose-600 line-through dark:text-rose-400">
                  {JSON.stringify(change.before?.[f]) ?? "—"}
                </td>
                <td className="py-0.5 text-emerald-700 dark:text-emerald-400">{JSON.stringify(change.after?.[f]) ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <pre className="max-h-48 overflow-auto rounded bg-zinc-50 p-2 text-[11px] text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
          {JSON.stringify(change.after ?? change.before, null, 2)}
        </pre>
      )}
    </div>
  );
}

export default function ActivityPage() {
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [source, setSource] = useState<"postgres" | "memory" | null>(null);
  const [outcome, setOutcome] = useState<AuditOutcome | "">("");
  const [entity, setEntity] = useState<AuditEntity | "">("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<AuditEntry["id"]>>(new Set());

  // New admin activity anywhere in the cluster arrives as an event on the live stream
  const events = useLiveTopic("events").data;
  const latestAdminEvent = useMemo(
    () => events?.find((e) => e.type === "admin.action" || e.type === "config.changed")?.id ?? null,
    [events]
  );
  const overview = useLiveTopic("overview").data;

  const loadFirstPage = useCallback(async () => {
    try {
      const page = await auditService.list({ outcome, entity });
      setItems(page.items);
      setCursor(page.next_cursor);
      setSource(page.source);
      setError(null);
    } catch (err) {
      setError(getErrorMessage(err, "Could not load the audit log"));
    } finally {
      setLoading(false);
    }
  }, [outcome, entity]);

  // Reload on filter change and whenever new admin activity is pushed (no polling)
  useEffect(() => {
    const timer = setTimeout(() => void loadFirstPage(), latestAdminEvent ? 300 : 0);
    return () => clearTimeout(timer);
  }, [loadFirstPage, latestAdminEvent]);

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await auditService.list({ outcome, entity, before: cursor });
      setItems((prev) => [...prev, ...page.items]);
      setCursor(page.next_cursor);
    } catch (err) {
      setError(getErrorMessage(err, "Could not load more entries"));
    } finally {
      setLoadingMore(false);
    }
  };

  const toggle = (id: AuditEntry["id"]) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const persistence = overview?.persistence;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            <ScrollText className="h-6 w-6" /> Activity
          </h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Every administrative request: who made it, what it changed, and whether it was allowed.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {persistence && (
            <Badge variant={persistence.enabled ? "success" : "warning"}>
              <Database className="mr-1 h-3 w-3" />
              {persistence.enabled ? `Saved to Postgres (${persistence.schema})` : "In memory only"}
            </Badge>
          )}
          <Button variant="outline" size="sm" onClick={() => void loadFirstPage()}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1.5">
              <CardTitle className="text-base">Audit log</CardTitle>
              <CardDescription>
                {source === "memory"
                  ? "Showing recent entries kept in memory (no control-plane database)."
                  : "Stored in Postgres with the configuration change it made, in the same transaction."}
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-lg border border-zinc-200 p-0.5 dark:border-zinc-800">
                {OUTCOMES.map((o) => (
                  <button
                    key={o.label}
                    onClick={() => setOutcome(o.value)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                      outcome === o.value
                        ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                        : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              <select
                value={entity}
                onChange={(e) => setEntity(e.target.value as AuditEntity | "")}
                className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-800 dark:bg-zinc-950"
              >
                {ENTITIES.map((e) => (
                  <option key={e.label} value={e.value}>
                    {e.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {error && <p className="px-6 pb-4 text-sm text-rose-600">{error}</p>}
          {loading ? (
            <p className="p-6 text-sm text-zinc-500">Loading…</p>
          ) : items.length === 0 ? (
            <p className="p-6 text-sm text-zinc-500">No matching activity yet.</p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-900">
              {items.map((entry) => {
                const open = expanded.has(entry.id);
                const hasDetail = entry.changes.length > 0 || entry.request !== null || entry.error;
                return (
                  <li key={entry.id} className="px-6 py-3">
                    <button
                      className="flex w-full items-start gap-3 text-left"
                      onClick={() => hasDetail && toggle(entry.id)}
                      aria-expanded={open}
                    >
                      <span className="mt-0.5 text-zinc-400">
                        {hasDetail ? open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" /> : <span className="inline-block w-4" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <Badge variant={OUTCOME_BADGE[entry.outcome]}>{entry.outcome}</Badge>
                          <span className="font-mono text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                            {describe(entry)}
                          </span>
                          {entry.target && <span className="font-mono text-xs text-zinc-500">→ {entry.target}</span>}
                          <span className="text-xs text-zinc-400">HTTP {entry.status}</span>
                          {entry.changes.length > 0 && (
                            <span className="text-xs text-violet-600 dark:text-violet-400">
                              {entry.changes.length} config change{entry.changes.length > 1 ? "s" : ""}
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block text-xs text-zinc-500">
                          {new Date(entry.at).toLocaleString()} · {entry.actor} from {entry.client_ip ?? "?"} via{" "}
                          {entry.instance}
                        </span>
                      </span>
                    </button>
                    {open && (
                      <div className="mt-3 space-y-2 pl-7">
                        {entry.error && <p className="text-xs text-rose-600">Not saved: {entry.error}</p>}
                        {entry.changes.map((c) => (
                          <ChangeDetail key={`${c.entity}:${c.id}`} change={c} />
                        ))}
                        {entry.changes.length === 0 && entry.request !== null && (
                          <pre className="max-h-48 overflow-auto rounded bg-zinc-50 p-2 text-[11px] text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                            {JSON.stringify(entry.request, null, 2)}
                          </pre>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {cursor && (
            <div className="border-t border-zinc-100 p-4 text-center dark:border-zinc-900">
              <Button variant="outline" size="sm" onClick={() => void loadMore()} disabled={loadingMore}>
                {loadingMore ? "Loading…" : "Load older entries"}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
