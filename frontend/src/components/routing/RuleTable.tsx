"use client";

import React from "react";
import {
  Route,
  Pencil,
  Trash2,
  Power,
  PowerOff,
  Cookie,
  Globe,
  Tag,
  FolderGit2,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Skeleton } from "@/components/ui/Skeleton";
import { RoutingRule } from "@/types/routing";

interface RuleTableProps {
  rules: RoutingRule[];
  loading?: boolean;
  onEdit: (rule: RoutingRule) => void;
  onDelete: (rule: RoutingRule) => void;
  onToggleEnabled: (rule: RoutingRule) => Promise<void>;
  onMovePriority: (ruleIndex: number, direction: "up" | "down") => Promise<void>;
}

export function RuleTable({
  rules,
  loading = false,
  onEdit,
  onDelete,
  onToggleEnabled,
  onMovePriority,
}: RuleTableProps) {
  if (loading) {
    return (
      <Card>
        <CardHeader>
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-72" />
        </CardHeader>
        <CardContent className="space-y-3 p-6 pt-0">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </CardContent>
      </Card>
    );
  }

  const renderTypeBadge = (type: RoutingRule["type"]) => {
    switch (type) {
      case "path":
        return (
          <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-blue-700 bg-blue-50 dark:bg-blue-950/40 dark:text-blue-400 px-2 py-0.5 rounded border border-blue-200 dark:border-blue-800">
            <FolderGit2 className="h-3 w-3" />
            PATH
          </span>
        );
      case "header":
        return (
          <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-purple-700 bg-purple-50 dark:bg-purple-950/40 dark:text-purple-400 px-2 py-0.5 rounded border border-purple-200 dark:border-purple-800">
            <Tag className="h-3 w-3" />
            HEADER
          </span>
        );
      case "host":
        return (
          <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-400 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
            <Globe className="h-3 w-3" />
            HOST
          </span>
        );
      default:
        return <Badge variant="default">{type}</Badge>;
    }
  };

  const renderCriteria = (rule: RoutingRule) => {
    if (rule.type === "path") {
      return (
        <div className="flex items-center gap-1.5 font-mono text-xs">
          <span className="text-[10px] uppercase font-semibold text-zinc-400">
            {rule.match.matchType}:
          </span>
          <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200 font-semibold">
            {rule.match.path}
          </code>
        </div>
      );
    }

    if (rule.type === "header") {
      return (
        <div className="flex items-center gap-1.5 font-mono text-xs">
          <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-purple-700 dark:bg-zinc-800 dark:text-purple-400 font-semibold">
            {rule.match.header}
          </code>
          <span className="text-zinc-400 font-sans text-xs">
            {rule.match.matchType === "regex" ? "~=" : "="}
          </span>
          <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
            {rule.match.value}
          </code>
          <span className="text-[10px] uppercase text-zinc-400">
            ({rule.match.matchType})
          </span>
        </div>
      );
    }

    if (rule.type === "host") {
      return (
        <div className="flex items-center gap-1.5 font-mono text-xs">
          <span className="text-[10px] uppercase font-semibold text-zinc-400">
            {rule.match.matchType}:
          </span>
          <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-emerald-700 dark:bg-zinc-800 dark:text-emerald-400 font-semibold">
            {rule.match.host}
          </code>
        </div>
      );
    }

    return null;
  };

  return (
    <Card className="overflow-hidden">
      <CardHeader>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Route className="h-5 w-5 text-zinc-500" />
            <div>
              <CardTitle>Application Routing Rules</CardTitle>
              <CardDescription>
                Rules evaluate requests in ascending priority order. First matching rule routes traffic to the designated backend group.
              </CardDescription>
            </div>
          </div>
          <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Total: {rules.length} Rules
          </span>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {rules.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-center text-zinc-500">
            <Route className="h-10 w-10 text-zinc-300 dark:text-zinc-700" />
            <p className="mt-3 text-sm font-semibold text-zinc-800 dark:text-zinc-200">
              No routing rules configured
            </p>
            <p className="text-xs text-zinc-400 mt-1">
              Add a custom routing rule using the &ldquo;Add Rule&rdquo; button above. All unrouted traffic flows to the default server pool.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-200 bg-zinc-50/60 dark:border-zinc-800 dark:bg-zinc-900/40 text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
                  <th className="py-3.5 px-4 text-center">Priority</th>
                  <th className="py-3.5 px-4">Rule Name</th>
                  <th className="py-3.5 px-3">Type</th>
                  <th className="py-3.5 px-4">Match Criteria</th>
                  <th className="py-3.5 px-4">Target Group</th>
                  <th className="py-3.5 px-4">Session Affinity</th>
                  <th className="py-3.5 px-3 text-center">Status</th>
                  <th className="py-3.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-900">
                {rules.map((rule, index) => {
                  return (
                    <tr
                      key={rule.id}
                      className="hover:bg-zinc-50/50 dark:hover:bg-zinc-900/30 transition-colors"
                    >
                      {/* Priority Rank & Up/Down Controls */}
                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1">
                          <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-zinc-100 dark:bg-zinc-800 font-mono text-xs font-bold text-zinc-700 dark:text-zinc-300 px-1.5">
                            #{rule.priority}
                          </span>
                          <div className="flex flex-col gap-0.5">
                            <button
                              onClick={() => onMovePriority(index, "up")}
                              disabled={index === 0}
                              className="rounded p-0.5 text-zinc-400 hover:text-zinc-700 disabled:opacity-30 dark:hover:text-zinc-200"
                              title="Increase priority (evaluate earlier)"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              onClick={() => onMovePriority(index, "down")}
                              disabled={index === rules.length - 1}
                              className="rounded p-0.5 text-zinc-400 hover:text-zinc-700 disabled:opacity-30 dark:hover:text-zinc-200"
                              title="Decrease priority (evaluate later)"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </td>

                      {/* Rule Name & ID */}
                      <td className="py-3.5 px-4">
                        <div>
                          <span className="font-semibold text-sm text-zinc-900 dark:text-zinc-100 block">
                            {rule.name}
                          </span>
                          <span className="font-mono text-[11px] text-zinc-400">
                            {rule.id}
                          </span>
                        </div>
                      </td>

                      {/* Rule Type */}
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        {renderTypeBadge(rule.type)}
                      </td>

                      {/* Match Criteria */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {renderCriteria(rule)}
                      </td>

                      {/* Target Group */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-zinc-800 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 rounded">
                          {rule.targetGroup}
                        </span>
                        {rule.canary?.enabled && rule.canary.targetGroup && (
                          <span
                            className="ml-1.5 inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-violet-700 bg-violet-50 dark:bg-violet-950/40 dark:text-violet-300 px-1.5 py-0.5 rounded border border-violet-200 dark:border-violet-800"
                            title="Canary release: share of matching requests sent to another group"
                          >
                            {rule.canary.weight}% → {rule.canary.targetGroup}
                          </span>
                        )}
                      </td>

                      {/* Session Affinity */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {rule.affinity?.enabled ? (
                          <div className="flex items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-amber-700 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-400 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800">
                              <Cookie className="h-3 w-3" />
                              {rule.affinity.cookieName || "LB_AFFINITY"}
                            </span>
                            <span className="text-[10px] text-zinc-400">
                              ({rule.affinity.ttlSeconds || 3600}s)
                            </span>
                          </div>
                        ) : (
                          <span className="text-[11px] text-zinc-400 font-mono">
                            Disabled
                          </span>
                        )}
                      </td>

                      {/* Status Enabled Toggle */}
                      <td className="py-3.5 px-3 text-center whitespace-nowrap">
                        <button
                          onClick={() => onToggleEnabled(rule)}
                          className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full transition-colors ${
                            rule.enabled
                              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400"
                              : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                          }`}
                        >
                          {rule.enabled ? (
                            <>
                              <Power className="h-3 w-3 text-emerald-500" />
                              Active
                            </>
                          ) : (
                            <>
                              <PowerOff className="h-3 w-3 text-zinc-400" />
                              Disabled
                            </>
                          )}
                        </button>
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => onEdit(rule)}
                            className="text-xs text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800"
                            title={`Edit ${rule.name}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => onDelete(rule)}
                            className="text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 border-rose-200 dark:border-rose-900/60"
                            title={`Delete ${rule.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
