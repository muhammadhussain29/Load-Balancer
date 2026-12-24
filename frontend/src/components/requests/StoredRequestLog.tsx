"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Database, Search } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState, ErrorNotice, inputClass } from "@/components/shared/PageHeader";
import { systemService, type RequestLogQuery } from "@/lib/api/systemService";
import { getErrorMessage } from "@/lib/errors";
import type { StoredRequest } from "@/types/system";

const statusVariant = (status: number) => (status >= 500 ? "danger" : status >= 400 ? "warning" : "success");

/**
 * The durable request log (Postgres, every replica, retained for days) with filters and
 * keyset paging; the live table above shows only this instance's most recent requests.
 */
export function StoredRequestLog() {
  const [filters, setFilters] = useState<RequestLogQuery>({});
  const [draftSearch, setDraftSearch] = useState("");
  const [items, setItems] = useState<StoredRequest[] | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [source, setSource] = useState<string>("database");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    async (before?: number | null) => {
      setLoading(true);
      try {
        const page = await systemService.getRequestLog({ ...filters, limit: 50, before: before ?? undefined });
        setItems((prev) => (before && prev ? [...prev, ...page.items] : page.items));
        setCursor(page.next_cursor);
        setSource(page.source);
        setError(null);
      } catch (err) {
        setError(getErrorMessage(err, "Stored request log unavailable"));
      } finally {
        setLoading(false);
      }
    },
    [filters]
  );

  useEffect(() => {
    // Reload from the first page when the filters change
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(null);
  }, [load]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Database className="h-4 w-4" /> Stored request history
        </CardTitle>
        <CardDescription>
          {source === "database"
            ? "Every proxied request from all replicas, kept for the retention period (load-test traffic excluded)."
            : "No control-plane database: showing this instance's in-memory window only."}
        </CardDescription>
        <form
          className="flex flex-wrap gap-2 pt-2"
          onSubmit={(e) => {
            e.preventDefault();
            setFilters((f) => ({ ...f, search: draftSearch.trim() || undefined }));
          }}
        >
          <select aria-label="Status filter" className={inputClass} value={filters.status ?? ""} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value || undefined }))}>
            <option value="">Any status</option>
            <option value="2xx">2xx</option>
            <option value="3xx">3xx</option>
            <option value="4xx">4xx</option>
            <option value="5xx">5xx</option>
            <option value="error">Failed</option>
          </select>
          <select aria-label="Method filter" className={inputClass} value={filters.method ?? ""} onChange={(e) => setFilters((f) => ({ ...f, method: e.target.value || undefined }))}>
            <option value="">Any method</option>
            {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <input aria-label="Server filter" placeholder="server id" className={`${inputClass} w-32`} value={filters.serverId ?? ""} onChange={(e) => setFilters((f) => ({ ...f, serverId: e.target.value || undefined }))} />
          <input aria-label="Path search" placeholder="path contains…" className={`${inputClass} w-48`} value={draftSearch} onChange={(e) => setDraftSearch(e.target.value)} />
          <Button type="submit" variant="outline" size="sm" className="h-9">
            <Search className="h-3.5 w-3.5" /> Search
          </Button>
        </form>
      </CardHeader>
      <CardContent className="p-0">
        {error ? (
          <div className="p-4">
            <ErrorNotice message={error} onRetry={() => void load(null)} />
          </div>
        ) : items === null ? (
          <div className="space-y-2 p-4">
            <Skeleton className="h-6" />
            <Skeleton className="h-6" />
          </div>
        ) : items.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No stored requests match" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-100 text-zinc-500 dark:border-zinc-800">
                <tr>
                  <th className="px-4 py-2 font-medium">Time</th>
                  <th className="px-4 py-2 font-medium">Method</th>
                  <th className="px-4 py-2 font-medium">Path</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Backend</th>
                  <th className="px-4 py-2 font-medium">Latency</th>
                  <th className="px-4 py-2 font-medium">Retries</th>
                  <th className="px-4 py-2 font-medium">Instance</th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.id} className="border-b border-zinc-50 last:border-0 dark:border-zinc-900" title={r.error ?? undefined}>
                    <td className="px-4 py-1.5 font-mono">{new Date(r.at).toLocaleString()}</td>
                    <td className="px-4 py-1.5 font-mono">{r.method}</td>
                    <td className="max-w-xs truncate px-4 py-1.5 font-mono">{r.path}</td>
                    <td className="px-4 py-1.5">
                      <Badge variant={statusVariant(r.status)}>{r.status}</Badge>
                    </td>
                    <td className="px-4 py-1.5 font-mono">{r.server_id ?? "—"}</td>
                    <td className="px-4 py-1.5 font-mono">{r.latency_ms.toFixed(1)} ms</td>
                    <td className="px-4 py-1.5 font-mono">{r.retries}</td>
                    <td className="px-4 py-1.5 font-mono text-zinc-400">{r.instance}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {cursor && (
          <div className="border-t border-zinc-100 p-3 text-center dark:border-zinc-800">
            <Button variant="outline" size="sm" disabled={loading} onClick={() => void load(cursor)}>
              {loading ? "Loading…" : "Load older requests"}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
