import React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/Skeleton";

interface KpiCardProps {
  title: string;
  value: string | number;
  description?: string;
  icon: React.ReactNode;
  iconColor?: string;
  iconBg?: string;
  badgeText?: string;
  badgeVariant?: "success" | "danger" | "warning" | "default";
  loading?: boolean;
}

export function KpiCard({
  title,
  value,
  description,
  icon,
  iconColor = "text-zinc-700 dark:text-zinc-300",
  iconBg = "bg-zinc-100 dark:bg-zinc-800",
  badgeText,
  badgeVariant = "default",
  loading = false,
}: KpiCardProps) {
  if (loading) {
    return (
      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-8 w-8 rounded-lg" />
        </div>
        <Skeleton className="h-8 w-28" />
        <Skeleton className="h-3 w-36" />
      </Card>
    );
  }

  const badgeStyles = {
    default: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400",
    success: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400",
    danger: "bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400",
    warning: "bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400",
  };

  return (
    <Card className="transition-all hover:border-zinc-300 dark:hover:border-zinc-700">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 p-5 pb-2 border-none">
        <CardTitle className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          {title}
        </CardTitle>
        <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${iconBg} ${iconColor}`}>
          {icon}
        </div>
      </CardHeader>
      <CardContent className="p-5 pt-0">
        <div className="flex items-baseline justify-between">
          <div className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            {value}
          </div>
          {badgeText && (
            <span
              className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${badgeStyles[badgeVariant]}`}
            >
              {badgeText}
            </span>
          )}
        </div>
        {description && (
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 truncate">
            {description}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
