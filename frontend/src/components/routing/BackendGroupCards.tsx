"use client";

import React from "react";
import { Server, Users, Box, Zap, ShieldCheck } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { BackendGroup } from "@/types/routing";

interface BackendGroupCardsProps {
  groups: BackendGroup[];
  loading?: boolean;
}

export function BackendGroupCards({ groups, loading = false }: BackendGroupCardsProps) {
  if (loading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-28 rounded-xl border border-zinc-200 bg-zinc-50/50 animate-pulse dark:border-zinc-800 dark:bg-zinc-900/50"
          />
        ))}
      </div>
    );
  }

  const getGroupIcon = (name: string) => {
    switch (name.toLowerCase()) {
      case "users":
        return <Users className="h-4 w-4 text-blue-500" />;
      case "products":
        return <Box className="h-4 w-4 text-indigo-500" />;
      case "special":
        return <Zap className="h-4 w-4 text-amber-500" />;
      default:
        return <Server className="h-4 w-4 text-zinc-500" />;
    }
  };

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {groups.map((group) => {
        const isWildcard = group.serverIds.includes("*");
        const serverCount = group.totalServers ?? group.serverIds.length;
        const activeCount = group.activeServers ?? serverCount;

        return (
          <Card key={group.name} className="relative overflow-hidden">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-800">
                    {getGroupIcon(group.name)}
                  </div>
                  <div>
                    <CardTitle className="text-sm font-semibold capitalize">
                      {group.name}
                    </CardTitle>
                  </div>
                </div>
                <Badge
                  variant={activeCount > 0 ? "success" : "warning"}
                  className="text-[10px] font-mono"
                >
                  {isWildcard
                    ? "Cluster Wildcard (*)"
                    : `${activeCount} / ${serverCount} Active`}
                </Badge>
              </div>
            </CardHeader>

            <CardContent className="space-y-2 pt-0">
              <p className="text-xs text-zinc-500 dark:text-zinc-400 line-clamp-1">
                {group.description || "Backend server group"}
              </p>

              <div className="flex flex-wrap gap-1 pt-1">
                {isWildcard ? (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-600 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 rounded">
                    <ShieldCheck className="h-3 w-3 text-emerald-500" />
                    All Servers
                  </span>
                ) : (
                  group.serverIds.map((sid) => (
                    <span
                      key={sid}
                      className="font-mono text-[11px] text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded"
                    >
                      {sid}
                    </span>
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
