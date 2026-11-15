"use client";

import React, { useState } from "react";
import { X, Settings } from "lucide-react";
import { ServerForm } from "./ServerForm";
import { BackendServer, ServerFormData } from "@/types/server";

interface EditServerModalProps {
  server: BackendServer | null;
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (serverId: string, data: Partial<ServerFormData>) => Promise<void>;
}

export function EditServerModal({
  server,
  isOpen,
  onClose,
  onSubmit,
}: EditServerModalProps) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!isOpen || !server) return null;

  const handleFormSubmit = async (data: ServerFormData) => {
    try {
      setIsSubmitting(true);
      setErrorMessage(null);
      await onSubmit(server.server_id, data);
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to update server";
      setErrorMessage(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div
        className="w-full max-w-lg rounded-xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-zinc-100 pb-3 mb-4 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-100 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
              <Settings className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Edit Server: <span className="font-mono text-blue-600 dark:text-blue-400">{server.server_id}</span>
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Modify backend parameters, network address, or routing weight.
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

        {/* Server Form */}
        <ServerForm
          initialData={{
            server_id: server.server_id,
            name: server.name || server.server_id,
            host: server.host,
            port: server.port,
            weight: server.weight || 1,
            enabled: server.enabled,
          }}
          isEdit={true}
          onSubmit={handleFormSubmit}
          onCancel={onClose}
          isSubmitting={isSubmitting}
          errorMessage={errorMessage}
        />
      </div>
    </div>
  );
}
