import React, { useState } from "react";
import { X, Copy, Check, Server, Clock, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { RequestLogItem } from "@/types/request";
import { MethodBadge, StatusCodeBadge, SuccessIndicator } from "./RequestStatusBadge";

interface RequestDetailsModalProps {
  request: RequestLogItem | null;
  onClose: () => void;
}

export function RequestDetailsModal({ request, onClose }: RequestDetailsModalProps) {
  const [copied, setCopied] = useState(false);

  if (!request) return null;

  const handleCopy = () => {
    navigator.clipboard.writeText(request.request_id);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const formattedDate = new Date(request.timestamp).toLocaleString();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div
        className="w-full max-w-xl rounded-xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-zinc-100 pb-4 dark:border-zinc-800">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <MethodBadge method={request.method} />
              <StatusCodeBadge statusCode={request.status_code} />
              <SuccessIndicator success={request.success} />
            </div>
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 font-mono">
              {request.path}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Content Details */}
        <div className="mt-4 space-y-4 text-xs">
          {/* Request ID */}
          <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-950/60 border border-zinc-200/60 dark:border-zinc-800/60">
            <div className="flex items-center justify-between text-zinc-500 dark:text-zinc-400 mb-1">
              <span>Request ID</span>
              <button
                onClick={handleCopy}
                className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <div className="font-mono text-zinc-900 dark:text-zinc-100 select-all font-medium">
              {request.request_id}
            </div>
          </div>

          {/* Grid stats */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-950/60 border border-zinc-200/60 dark:border-zinc-800/60">
              <div className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400 mb-1">
                <Server className="h-3.5 w-3.5" />
                <span>Selected Backend</span>
              </div>
              <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                {request.selected_backend ? (
                  <span>
                    {request.selected_backend}{" "}
                    <span className="font-normal text-zinc-400">(:{request.backend_port})</span>
                  </span>
                ) : (
                  <span className="text-zinc-400 italic">None (Pool exhausted)</span>
                )}
              </div>
            </div>

            <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-950/60 border border-zinc-200/60 dark:border-zinc-800/60">
              <div className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400 mb-1">
                <Clock className="h-3.5 w-3.5" />
                <span>Response Time</span>
              </div>
              <div className="font-semibold text-zinc-900 dark:text-zinc-100 font-mono">
                {request.response_time_ms.toFixed(2)} ms
              </div>
            </div>
          </div>

          {/* Timestamp */}
          <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-950/60 border border-zinc-200/60 dark:border-zinc-800/60">
            <span className="text-zinc-500 dark:text-zinc-400">Timestamp</span>
            <div className="mt-0.5 font-mono text-zinc-800 dark:text-zinc-200">
              {formattedDate}{" "}
              <span className="text-zinc-400 text-[10px]">({request.timestamp})</span>
            </div>
          </div>

          {/* Error Message if Present */}
          {request.error && (
            <div className="rounded-lg bg-rose-50 p-3 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60">
              <div className="flex items-center gap-1.5 text-rose-600 dark:text-rose-400 font-semibold mb-1">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>Upstream Error</span>
              </div>
              <div className="font-mono text-rose-700 dark:text-rose-300">
                {request.error}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="mt-6 flex justify-end">
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
