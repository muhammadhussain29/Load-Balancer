import React from "react";
import { Badge } from "@/components/ui/Badge";
import { CheckCircle2, XCircle, Clock } from "lucide-react";

interface MethodBadgeProps {
  method: string;
}

export function MethodBadge({ method }: MethodBadgeProps) {
  const m = method.toUpperCase();
  let variant: "default" | "outline" | "success" | "warning" | "danger" = "default";
  let customClass = "";

  switch (m) {
    case "GET":
      variant = "default";
      customClass = "bg-blue-500/10 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400 border-blue-500/20";
      break;
    case "POST":
      variant = "success";
      customClass = "bg-emerald-500/10 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400 border-emerald-500/20";
      break;
    case "PUT":
    case "PATCH":
      variant = "warning";
      customClass = "bg-amber-500/10 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400 border-amber-500/20";
      break;
    case "DELETE":
      variant = "danger";
      customClass = "bg-rose-500/10 text-rose-600 dark:bg-rose-900/30 dark:text-rose-400 border-rose-500/20";
      break;
    default:
      variant = "outline";
  }

  return (
    <Badge variant={variant} className={`font-mono font-semibold uppercase tracking-wider text-[11px] ${customClass}`}>
      {m}
    </Badge>
  );
}

interface StatusCodeBadgeProps {
  statusCode: number;
}

export function StatusCodeBadge({ statusCode }: StatusCodeBadgeProps) {
  let customClass = "";

  if (statusCode >= 200 && statusCode < 300) {
    customClass = "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 border-emerald-300 dark:border-emerald-800";
  } else if (statusCode >= 300 && statusCode < 400) {
    customClass = "bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400 border-blue-300 dark:border-blue-800";
  } else if (statusCode >= 400 && statusCode < 500) {
    customClass = "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400 border-amber-300 dark:border-amber-800";
  } else {
    customClass = "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400 border-rose-300 dark:border-rose-800";
  }

  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-mono font-bold border ${customClass}`}>
      {statusCode}
    </span>
  );
}

interface ResponseTimePillProps {
  ms: number;
}

export function ResponseTimePill({ ms }: ResponseTimePillProps) {
  let color = "text-zinc-600 dark:text-zinc-400";
  if (ms > 500) {
    color = "text-rose-600 dark:text-rose-400 font-semibold";
  } else if (ms > 100) {
    color = "text-amber-600 dark:text-amber-400";
  }

  return (
    <span className={`inline-flex items-center gap-1 font-mono text-xs ${color}`}>
      <Clock className="h-3 w-3 opacity-70" />
      {ms.toFixed(1)}ms
    </span>
  );
}

interface SuccessIndicatorProps {
  success: boolean;
}

export function SuccessIndicator({ success }: SuccessIndicatorProps) {
  if (success) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Success
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">
      <XCircle className="h-3.5 w-3.5" />
      Failed
    </span>
  );
}
