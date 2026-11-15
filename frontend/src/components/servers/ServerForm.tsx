"use client";

import React, { useState } from "react";
import { ServerFormData } from "@/types/server";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { AlertCircle } from "lucide-react";

interface ServerFormProps {
  initialData?: Partial<ServerFormData>;
  isEdit?: boolean;
  onSubmit: (data: ServerFormData) => Promise<void> | void;
  onCancel: () => void;
  isSubmitting?: boolean;
  errorMessage?: string | null;
}

export function ServerForm({
  initialData,
  isEdit = false,
  onSubmit,
  onCancel,
  isSubmitting = false,
  errorMessage,
}: ServerFormProps) {
  const [serverId, setServerId] = useState(initialData?.server_id || "");
  const [name, setName] = useState(initialData?.name || "");
  const [host, setHost] = useState(initialData?.host || "localhost");
  const [port, setPort] = useState<string>(
    initialData?.port ? String(initialData.port) : ""
  );
  const [weight, setWeight] = useState<string>(
    initialData?.weight ? String(initialData.weight) : "1"
  );
  const [enabled, setEnabled] = useState<boolean>(
    initialData?.enabled !== undefined ? initialData.enabled : true
  );

  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    // Validate server_id on creation
    if (!isEdit) {
      const trimmedId = serverId.trim();
      if (!trimmedId) {
        setValidationError("Server ID is required.");
        return;
      }
      if (!/^[a-zA-Z0-9_-]+$/.test(trimmedId)) {
        setValidationError(
          "Server ID can only contain letters, numbers, hyphens, and underscores."
        );
        return;
      }
    }

    // Validate host
    const trimmedHost = host.trim();
    if (!trimmedHost) {
      setValidationError("Host is required (e.g. localhost or 127.0.0.1).");
      return;
    }

    // Validate port
    const numPort = Number(port);
    if (!Number.isInteger(numPort) || numPort < 1 || numPort > 65535) {
      setValidationError("Port must be a valid integer between 1 and 65535.");
      return;
    }

    // Validate weight
    const numWeight = Number(weight);
    if (!Number.isInteger(numWeight) || numWeight < 1 || numWeight > 100) {
      setValidationError("Weight must be an integer between 1 and 100.");
      return;
    }

    const formData: ServerFormData = {
      ...(isEdit ? {} : { server_id: serverId.trim() }),
      name: name.trim() || undefined,
      host: trimmedHost,
      port: numPort,
      weight: numWeight,
      enabled,
    };

    onSubmit(formData);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4 text-xs">
      {/* Error Banners */}
      {(validationError || errorMessage) && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" />
          <span>{validationError || errorMessage}</span>
        </div>
      )}

      {/* Server ID */}
      <div>
        <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
          Server Identifier (Unique ID) <span className="text-rose-500">*</span>
        </label>
        <input
          type="text"
          value={serverId}
          onChange={(e) => setServerId(e.target.value)}
          disabled={isEdit || isSubmitting}
          placeholder="e.g. server-4"
          className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-mono text-zinc-900 placeholder-zinc-400 focus:border-blue-500 focus:outline-hidden disabled:bg-zinc-100 disabled:text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:disabled:bg-zinc-900"
          required={!isEdit}
        />
        {isEdit && (
          <p className="mt-1 text-[11px] text-zinc-400">
            Server ID is immutable and cannot be changed after creation.
          </p>
        )}
      </div>

      {/* Display Name */}
      <div>
        <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
          Friendly Name (Optional)
        </label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={isSubmitting}
          placeholder="e.g. Microservice Worker Node 4"
          className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-900 placeholder-zinc-400 focus:border-blue-500 focus:outline-hidden dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
        />
      </div>

      {/* Host & Port Grid */}
      <div className="grid grid-cols-3 gap-3">
        <div className="col-span-2">
          <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
            Host / IP <span className="text-rose-500">*</span>
          </label>
          <input
            type="text"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            disabled={isSubmitting}
            placeholder="localhost"
            className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-mono text-zinc-900 placeholder-zinc-400 focus:border-blue-500 focus:outline-hidden dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
            required
          />
        </div>

        <div>
          <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
            Port <span className="text-rose-500">*</span>
          </label>
          <input
            type="number"
            value={port}
            onChange={(e) => setPort(e.target.value)}
            disabled={isSubmitting}
            placeholder="8004"
            min={1}
            max={65535}
            className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-mono text-zinc-900 placeholder-zinc-400 focus:border-blue-500 focus:outline-hidden dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
            required
          />
        </div>
      </div>

      {/* Weight & Enabled Status */}
      <div className="grid grid-cols-2 gap-3 pt-1">
        <div>
          <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
            Routing Weight (1-100)
          </label>
          <input
            type="number"
            value={weight}
            onChange={(e) => setWeight(e.target.value)}
            disabled={isSubmitting}
            min={1}
            max={100}
            className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-mono text-zinc-900 focus:border-blue-500 focus:outline-hidden dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
          />
          <p className="mt-1 text-[11px] text-zinc-400">
            For future weighted distribution algorithms.
          </p>
        </div>

        <div className="flex flex-col justify-center">
          <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-2">
            Server Activation
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              disabled={isSubmitting}
              className="h-4 w-4 rounded border-zinc-300 text-blue-600 focus:ring-blue-500"
            />
            <span className="text-xs text-zinc-800 dark:text-zinc-200 font-medium">
              Enable in Server Pool immediately
            </span>
          </label>
        </div>
      </div>

      {/* Form Buttons */}
      <div className="flex items-center justify-end gap-2 pt-4 border-t border-zinc-100 dark:border-zinc-800">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onCancel}
          disabled={isSubmitting}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={isSubmitting}
        >
          {isSubmitting && <Spinner size="sm" className="mr-1.5" />}
          {isEdit ? "Save Changes" : "Add Server to Pool"}
        </Button>
      </div>
    </form>
  );
}
