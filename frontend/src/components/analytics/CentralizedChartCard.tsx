"use client";

import React from "react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Layers } from "lucide-react";

interface CentralizedChartCardProps {
  title: string;
  description: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  empty?: boolean;
  emptyMessage?: string;
  className?: string;
  heightClass?: string;
}

export function CentralizedChartCard({
  title,
  description,
  children,
  action,
  empty = false,
  emptyMessage = "No requests recorded yet to generate this chart. Dispatch requests to populate live data.",
  className = "",
  heightClass = "h-72",
}: CentralizedChartCardProps) {
  return (
    <Card className={`overflow-hidden ${className}`}>
      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
        <div>
          <CardTitle className="text-base font-semibold">{title}</CardTitle>
          <CardDescription className="text-xs">{description}</CardDescription>
        </div>
        {action && <div>{action}</div>}
      </CardHeader>
      <CardContent>
        {empty ? (
          <div className={`flex flex-col items-center justify-center rounded-lg border border-dashed border-zinc-200 bg-zinc-50/50 p-6 text-center dark:border-zinc-800 dark:bg-zinc-950/40 ${heightClass}`}>
            <Layers className="h-8 w-8 text-zinc-400 dark:text-zinc-500 mb-2" />
            <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 max-w-xs">
              {emptyMessage}
            </p>
          </div>
        ) : (
          <div className={`w-full ${heightClass}`}>
            {children}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
