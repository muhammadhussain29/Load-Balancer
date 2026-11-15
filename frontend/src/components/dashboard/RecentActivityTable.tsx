import React from "react";
import Link from "next/link";
import { History, ArrowRight, CheckCircle2, AlertCircle } from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/Skeleton";
import { RequestLogItem } from "@/types/request";

interface RecentActivityTableProps {
  requests: RequestLogItem[];
  loading?: boolean;
}

export function RecentActivityTable({
  requests = [],
  loading = false,
}: RecentActivityTableProps) {
  if (loading) {
    return (
      <Card className="h-full">
        <CardHeader>
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-4 w-48" />
        </CardHeader>
        <CardContent className="space-y-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </CardContent>
      </Card>
    );
  }

  const getMethodBadge = (method: string) => {
    const styles: Record<string, string> = {
      GET: "bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-400 border-blue-200 dark:border-blue-900",
      POST: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900",
      PUT: "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400 border-amber-200 dark:border-amber-900",
      DELETE: "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-400 border-rose-200 dark:border-rose-900",
    };

    return (
      <span
        className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
          styles[method] || "bg-zinc-100 text-zinc-700 border-zinc-200"
        }`}
      >
        {method}
      </span>
    );
  };

  const getStatusBadge = (code: number, success: boolean) => {
    const is2xx = code >= 200 && code < 300;
    const is3xx = code >= 300 && code < 400;
    const is4xx = code >= 400 && code < 500;

    const color = is2xx
      ? "text-emerald-600 dark:text-emerald-400"
      : is3xx
      ? "text-blue-600 dark:text-blue-400"
      : is4xx
      ? "text-amber-600 dark:text-amber-400"
      : "text-rose-600 dark:text-rose-400";

    return (
      <span className={`inline-flex items-center gap-1 font-mono text-xs font-semibold ${color}`}>
        {success ? (
          <CheckCircle2 className="h-3 w-3" />
        ) : (
          <AlertCircle className="h-3 w-3" />
        )}
        {code}
      </span>
    );
  };

  return (
    <Card className="h-full flex flex-col justify-between">
      <div>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-zinc-500" />
              <CardTitle>Recent Activity</CardTitle>
            </div>
            <CardDescription>Latest HTTP requests processed by the balancer.</CardDescription>
          </div>
          <Link
            href="/requests"
            className="flex items-center gap-1 text-xs font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            <span>View all</span>
            <ArrowRight className="h-3 w-3" />
          </Link>
        </CardHeader>

        <CardContent className="p-0">
          {requests.length === 0 ? (
            <div className="flex flex-col items-center justify-center p-8 text-center text-zinc-500">
              <History className="h-8 w-8 text-zinc-300 dark:text-zinc-700" />
              <p className="mt-2 text-sm font-medium">No requests recorded yet</p>
              <p className="text-xs text-zinc-400">
                Click &quot;Send Test Request&quot; above to generate live traffic.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-zinc-100 dark:divide-zinc-900">
              {requests.map((req) => (
                <div
                  key={req.request_id}
                  className="flex items-center justify-between p-3.5 px-6 hover:bg-zinc-50/60 dark:hover:bg-zinc-900/40 transition-colors text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {getMethodBadge(req.method)}
                    <span className="font-mono text-zinc-700 dark:text-zinc-300 truncate max-w-[130px] sm:max-w-[200px]">
                      {req.path}
                    </span>
                  </div>

                  <div className="flex items-center gap-4 shrink-0">
                    <span className="hidden sm:inline-block rounded bg-zinc-100 px-2 py-0.5 font-mono text-[11px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                      {req.selected_backend ? `${req.selected_backend}:${req.backend_port}` : "none"}
                    </span>

                    {getStatusBadge(req.status_code, req.success)}

                    <span className="font-mono text-[11px] text-zinc-400 w-14 text-right">
                      {req.response_time_ms}ms
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </div>

      <div className="border-t border-zinc-100 p-3 px-6 text-right dark:border-zinc-900">
        <Link
          href="/requests"
          className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          Inspect detailed request payload and headers →
        </Link>
      </div>
    </Card>
  );
}
