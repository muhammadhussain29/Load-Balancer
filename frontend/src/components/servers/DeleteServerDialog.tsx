"use client";

import React, { useState } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { BackendServer } from "@/types/server";

interface DeleteServerDialogProps {
  server: BackendServer | null;
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (serverId: string, drainFirst?: boolean) => Promise<void>;
}

export function DeleteServerDialog({
  server,
  isOpen,
  onClose,
  onConfirm,
}: DeleteServerDialogProps) {
  const [isDeleting, setIsDeleting] = useState(false);
  const [drainFirst, setDrainFirst] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!isOpen || !server) return null;

  const hasActiveRequests = (server.active_requests || 0) > 0;

  const handleDelete = async () => {
    try {
      setIsDeleting(true);
      setErrorMessage(null);
      await onConfirm(server.server_id, hasActiveRequests ? drainFirst : false);
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to remove server";
      setErrorMessage(msg);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div
        className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400">
            <Trash2 className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Remove Backend Server
            </h3>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Are you sure you want to remove{" "}
              <strong className="font-mono text-zinc-800 dark:text-zinc-200">
                {server.server_id}
              </strong>{" "}
              ({server.host}:{server.port}) from the active server pool?
            </p>
          </div>
        </div>

        {/* Active Requests Warning */}
        {hasActiveRequests && (
          <div className="mt-4 space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                <strong>Warning:</strong> This server currently has{" "}
                <strong>{server.active_requests} in-flight request(s)</strong>.
              </span>
            </div>
            <label className="flex items-center gap-2 cursor-pointer font-medium text-amber-900 dark:text-amber-200">
              <input
                type="checkbox"
                checked={drainFirst}
                onChange={(e) => setDrainFirst(e.target.checked)}
                className="h-4 w-4 rounded border-amber-300 text-amber-600 focus:ring-amber-500"
              />
              <span>Gracefully drain first (recommended: allow in-flight requests to complete)</span>
            </label>
          </div>
        )}

        {/* Error message */}
        {errorMessage && (
          <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
            {errorMessage}
          </div>
        )}

        {/* Actions */}
        <div className="mt-6 flex items-center justify-end gap-2 border-t border-zinc-100 pt-4 dark:border-zinc-800">
          <Button
            variant="outline"
            size="sm"
            onClick={onClose}
            disabled={isDeleting}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={handleDelete}
            disabled={isDeleting}
          >
            {isDeleting && <Spinner size="sm" className="mr-1.5" />}
            Confirm Removal
          </Button>
        </div>
      </div>
    </div>
  );
}
