"use client";

import React, { useState } from "react";
import { Power, PowerOff, Pencil, Trash2, FlaskConical, RefreshCw, Play, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { BackendServer } from "@/types/server";

interface ServerActionsProps {
  server: BackendServer;
  onEnable: (serverId: string) => Promise<void>;
  onDisable: (serverId: string) => Promise<void>;
  onDrain?: (serverId: string) => Promise<void>;
  onUndrain?: (serverId: string) => Promise<void>;
  onResetCircuit?: (serverId: string) => Promise<void>;
  onEdit?: (server: BackendServer) => void;
  onDelete?: (server: BackendServer) => void;
  onSimulate?: (server: BackendServer) => void;
}

export function ServerActions({
  server,
  onEnable,
  onDisable,
  onDrain,
  onUndrain,
  onResetCircuit,
  onEdit,
  onDelete,
  onSimulate,
}: ServerActionsProps) {
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleToggle = async () => {
    if (server.enabled) {
      // Disabling is an important administrative action -> Prompt confirmation
      setShowConfirm(true);
    } else {
      // Enabling is non-destructive -> Enable directly
      try {
        setLoading(true);
        await onEnable(server.server_id);
      } finally {
        setLoading(false);
      }
    }
  };

  const confirmDisable = async () => {
    try {
      setLoading(true);
      await onDisable(server.server_id);
      setShowConfirm(false);
    } finally {
      setLoading(false);
    }
  };

  const isCircuitTripped =
    server.circuit_breaker?.state === "OPEN" ||
    server.circuit_breaker?.state === "HALF_OPEN";

  return (
    <>
      <div className="flex items-center gap-1.5">
        {/* Circuit Breaker Manual Reset */}
        {isCircuitTripped && onResetCircuit && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onResetCircuit(server.server_id)}
            className="text-xs text-amber-600 hover:text-amber-700 hover:bg-amber-50 dark:hover:bg-amber-950/40 border-amber-300 dark:border-amber-800"
            title={`Reset circuit breaker for ${server.server_id}`}
          >
            <ShieldCheck className="h-3.5 w-3.5 mr-1" />
            Reset CB
          </Button>
        )}

        {/* Drain / Undrain Action */}
        {server.draining && onUndrain ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onUndrain(server.server_id)}
            className="text-xs text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800"
            title={`Cancel draining and restore ${server.server_id} to traffic`}
          >
            <Play className="h-3.5 w-3.5 mr-1" />
            Undrain
          </Button>
        ) : onDrain ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onDrain(server.server_id)}
            className="text-xs text-amber-600 hover:text-amber-700 hover:bg-amber-50 dark:hover:bg-amber-950/40 border-amber-200 dark:border-amber-900"
            title={`Drain ${server.server_id}: let in-flight finish without new traffic`}
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1" />
            Drain
          </Button>
        ) : null}

        {server.enabled ? (
          <Button
            variant="outline"
            size="sm"
            onClick={handleToggle}
            isLoading={loading}
            className="text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 border-rose-200 dark:border-rose-900"
            title={`Disable ${server.server_id} from receiving traffic`}
          >
            <PowerOff className="h-3.5 w-3.5 mr-1" />
            Disable
          </Button>
        ) : (
          <Button
            variant="primary"
            size="sm"
            onClick={handleToggle}
            isLoading={loading}
            className="text-xs bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-700 dark:hover:bg-emerald-600"
            title={`Re-enable ${server.server_id} in rotation`}
          >
            <Power className="h-3.5 w-3.5 mr-1" />
            Enable
          </Button>
        )}

        {onEdit && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onEdit(server)}
            className="text-xs text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800"
            title={`Edit ${server.server_id} configuration`}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        )}

        {onSimulate && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onSimulate(server)}
            className="text-xs text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 border-indigo-200 dark:border-indigo-900/60"
            title={`Simulate latency or outage on ${server.server_id}`}
          >
            <FlaskConical className="h-3.5 w-3.5" />
          </Button>
        )}

        {onDelete && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onDelete(server)}
            className="text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 border-rose-200 dark:border-rose-900/60"
            title={`Remove ${server.server_id} from pool`}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>

      {/* Confirmation Modal for Disabling */}
      <ConfirmModal
        isOpen={showConfirm}
        title={`Disable Server ${server.server_id}?`}
        message={`Disabling ${server.server_id} on port ${server.port} will immediately exclude it from the rotation. No new client requests will be forwarded to this node until it is manually re-enabled.`}
        confirmText="Yes, Disable Server"
        cancelText="Keep Active"
        variant="danger"
        isLoading={loading}
        onConfirm={confirmDisable}
        onCancel={() => setShowConfirm(false)}
      />
    </>
  );
}
