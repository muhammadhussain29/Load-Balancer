"use client";

import React, { useState } from "react";
import { X, FlaskConical, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { BackendServer, ServerSimulationConfig } from "@/types/server";

interface ServerSimulationModalProps {
  server: BackendServer | null;
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (serverId: string, config: ServerSimulationConfig) => Promise<void>;
}

export function ServerSimulationModal({
  server,
  isOpen,
  onClose,
  onSubmit,
}: ServerSimulationModalProps) {
  if (!isOpen || !server) return null;

  return (
    <ServerSimulationModalContent
      key={server.server_id}
      server={server}
      onClose={onClose}
      onSubmit={onSubmit}
    />
  );
}

function ServerSimulationModalContent({
  server,
  onClose,
  onSubmit,
}: {
  server: BackendServer;
  onClose: () => void;
  onSubmit: (serverId: string, config: ServerSimulationConfig) => Promise<void>;
}) {
  const [delay, setDelay] = useState<number>(server.simulation?.delay || 0);
  const [failed, setFailed] = useState<boolean>(server.simulation?.failed || false);
  const [failureStatus, setFailureStatus] = useState<number>(
    server.simulation?.failure_status || 500
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSubmitting(true);
      setErrorMessage(null);
      await onSubmit(server.server_id, {
        delay,
        failed,
        failure_status: failureStatus,
      });
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to update simulation";
      setErrorMessage(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetToNormal = async () => {
    try {
      setIsSubmitting(true);
      setErrorMessage(null);
      await onSubmit(server.server_id, {
        delay: 0,
        failed: false,
      });
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to reset simulation";
      setErrorMessage(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const PRESETS = [0, 100, 500, 1000, 2000, 3000];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div
        className="w-full max-w-lg rounded-xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-zinc-100 pb-3 mb-4 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-100 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
              <FlaskConical className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Behavior Simulation: <span className="font-mono text-indigo-600 dark:text-indigo-400">{server.server_id}</span>
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Configure artificial delay or simulate outage for performance testing.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isSubmitting}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Error message */}
        {errorMessage && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
            {errorMessage}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Delay control */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Artificial Response Delay (Milliseconds)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={30000}
                step={50}
                value={delay}
                onChange={(e) => setDelay(Math.max(0, parseInt(e.target.value, 10) || 0))}
                className="w-32 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-mono text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
              <span className="text-xs text-zinc-500">ms artificial wait per request</span>
            </div>

            {/* Quick presets */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {PRESETS.map((p) => (
                <button
                  type="button"
                  key={p}
                  onClick={() => setDelay(p)}
                  className={`rounded px-2.5 py-1 text-xs font-mono transition-colors ${
                    delay === p
                      ? "bg-indigo-600 text-white font-bold"
                      : "bg-zinc-100 hover:bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                  }`}
                >
                  {p === 0 ? "0ms (None)" : `${p}ms`}
                </button>
              ))}
            </div>
          </div>

          {/* Failure Simulation */}
          <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <label className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 text-rose-500" />
                  Simulate Server Outage / Failure
                </label>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  When enabled, all health probes and application requests immediately fail.
                </p>
              </div>
              <input
                type="checkbox"
                checked={failed}
                onChange={(e) => setFailed(e.target.checked)}
                className="h-4 w-4 rounded border-zinc-300 text-rose-600 focus:ring-rose-500"
              />
            </div>

            {failed && (
              <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center gap-2">
                <label className="text-xs text-zinc-600 dark:text-zinc-400">
                  HTTP Status to Return:
                </label>
                <select
                  value={failureStatus}
                  onChange={(e) => setFailureStatus(parseInt(e.target.value, 10))}
                  className="rounded border border-zinc-200 bg-white px-2 py-1 text-xs font-mono text-zinc-800 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                >
                  <option value={500}>500 Internal Server Error</option>
                  <option value={502}>502 Bad Gateway</option>
                  <option value={503}>503 Service Unavailable</option>
                  <option value={504}>504 Gateway Timeout</option>
                </select>
              </div>
            )}
          </div>

          {/* Action buttons */}
          <div className="flex items-center justify-between border-t border-zinc-100 pt-4 dark:border-zinc-800">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleResetToNormal}
              disabled={isSubmitting}
              className="text-xs text-zinc-600"
            >
              Reset to Normal (0ms)
            </Button>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onClose}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={isSubmitting}
                className="bg-indigo-600 hover:bg-indigo-700"
              >
                {isSubmitting && <Spinner size="sm" className="mr-1.5" />}
                Apply Simulation
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
