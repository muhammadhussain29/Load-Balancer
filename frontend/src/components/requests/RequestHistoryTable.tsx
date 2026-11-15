import React from "react";
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Server,
  Layers,
  Info,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { RequestLogItem } from "@/types/request";
import {
  MethodBadge,
  StatusCodeBadge,
  ResponseTimePill,
  SuccessIndicator,
} from "./RequestStatusBadge";

interface RequestHistoryTableProps {
  requests: RequestLogItem[];
  page: number;
  totalPages: number;
  total: number;
  limit: number;
  hasNext: boolean;
  hasPrev: boolean;
  loading: boolean;
  onPageChange: (newPage: number) => void;
  onSelectRequest: (request: RequestLogItem) => void;
  onResetFilters?: () => void;
  isFiltered?: boolean;
}

export function RequestHistoryTable({
  requests,
  page,
  totalPages,
  total,
  limit,
  hasNext,
  hasPrev,
  loading,
  onPageChange,
  onSelectRequest,
  onResetFilters,
  isFiltered = false,
}: RequestHistoryTableProps) {
  // Skeleton loading rows
  if (loading && requests.length === 0) {
    return (
      <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
        <div className="p-4 border-b border-zinc-200 dark:border-zinc-800">
          <div className="h-5 w-48 rounded bg-zinc-200 animate-pulse dark:bg-zinc-800" />
        </div>
        <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="flex items-center gap-4 p-4 animate-pulse">
              <div className="h-4 w-28 rounded bg-zinc-200 dark:bg-zinc-800" />
              <div className="h-4 w-16 rounded bg-zinc-200 dark:bg-zinc-800" />
              <div className="h-4 w-40 rounded bg-zinc-200 dark:bg-zinc-800" />
              <div className="h-4 w-20 rounded bg-zinc-200 dark:bg-zinc-800" />
              <div className="h-4 w-12 rounded bg-zinc-200 dark:bg-zinc-800" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Empty state
  if (requests.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-300 bg-white p-12 text-center shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-zinc-100 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500">
          <Layers className="h-6 w-6" />
        </div>
        <h3 className="mt-4 text-base font-semibold text-zinc-900 dark:text-zinc-100">
          {isFiltered ? "No matching requests found" : "No request history yet"}
        </h3>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 max-w-sm">
          {isFiltered
            ? "Try adjusting your search query, HTTP method, status or backend filter."
            : "Send requests to http://localhost:9000/ to start inspecting live round-robin traffic."}
        </p>
        {isFiltered && onResetFilters && (
          <Button
            variant="outline"
            size="sm"
            onClick={onResetFilters}
            className="mt-4 text-xs"
          >
            Clear All Filters
          </Button>
        )}
      </div>
    );
  }

  const startRecord = (page - 1) * limit + 1;
  const endRecord = Math.min(page * limit, total);

  return (
    <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-zinc-200 bg-zinc-50/75 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/50 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-3 font-semibold">Request ID</th>
              <th className="px-4 py-3 font-semibold">Timestamp</th>
              <th className="px-4 py-3 font-semibold">Method</th>
              <th className="px-4 py-3 font-semibold">Path</th>
              <th className="px-4 py-3 font-semibold">Backend</th>
              <th className="px-4 py-3 font-semibold">Port</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold">Latency</th>
              <th className="px-4 py-3 font-semibold">Result</th>
              <th className="px-4 py-3 text-right font-semibold">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
            {requests.map((item) => (
              <tr
                key={item.request_id}
                onClick={() => onSelectRequest(item)}
                className="group cursor-pointer hover:bg-zinc-50/80 dark:hover:bg-zinc-800/50 transition-colors"
              >
                {/* Request ID */}
                <td className="px-4 py-3 font-mono text-[11px] text-zinc-600 dark:text-zinc-400">
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                    {item.request_id.slice(0, 8)}
                  </span>
                  ...
                </td>

                {/* Timestamp */}
                <td className="px-4 py-3 whitespace-nowrap text-zinc-500 dark:text-zinc-400 font-mono text-[11px]">
                  {new Date(item.timestamp).toLocaleTimeString()}
                </td>

                {/* HTTP Method */}
                <td className="px-4 py-3 whitespace-nowrap">
                  <MethodBadge method={item.method} />
                </td>

                {/* Request Path */}
                <td className="px-4 py-3 font-mono text-zinc-800 dark:text-zinc-200 max-w-[200px] truncate" title={item.path}>
                  {item.path}
                </td>

                {/* Selected Backend */}
                <td className="px-4 py-3 whitespace-nowrap">
                  {item.selected_backend ? (
                    <span className="inline-flex items-center gap-1 font-medium text-zinc-900 dark:text-zinc-100">
                      <Server className="h-3 w-3 text-zinc-400" />
                      {item.selected_backend}
                    </span>
                  ) : (
                    <span className="text-zinc-400 italic">None</span>
                  )}
                </td>

                {/* Backend Port */}
                <td className="px-4 py-3 font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                  {item.backend_port ? `:${item.backend_port}` : "-"}
                </td>

                {/* Status Code */}
                <td className="px-4 py-3 whitespace-nowrap">
                  <StatusCodeBadge statusCode={item.status_code} />
                </td>

                {/* Latency */}
                <td className="px-4 py-3 whitespace-nowrap">
                  <ResponseTimePill ms={item.response_time_ms} />
                </td>

                {/* Success/Failure */}
                <td className="px-4 py-3 whitespace-nowrap">
                  <SuccessIndicator success={item.success} />
                </td>

                {/* Actions */}
                <td className="px-4 py-3 text-right whitespace-nowrap">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectRequest(item);
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:bg-zinc-700/60 transition-colors"
                    title="View Request Details"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>View</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 bg-zinc-50/50 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-950/40">
        <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <Info className="h-3.5 w-3.5" />
          <span>
            Showing <strong className="text-zinc-800 dark:text-zinc-200">{startRecord}</strong> to{" "}
            <strong className="text-zinc-800 dark:text-zinc-200">{endRecord}</strong> of{" "}
            <strong className="text-zinc-800 dark:text-zinc-200">{total}</strong> total requests
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              disabled={!hasPrev || loading}
              onClick={() => onPageChange(page - 1)}
              className="h-8 w-8 p-0"
              title="Previous Page"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!hasNext || loading}
              onClick={() => onPageChange(page + 1)}
              className="h-8 w-8 p-0"
              title="Next Page"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
