"use client";

import React, { useState } from "react";
import { X, Route, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import {
  RoutingRule,
  RuleFormData,
  BackendGroup,
  RouteType,
  MatchType
} from "@/types/routing";

interface AddEditRuleModalProps {
  isOpen: boolean;
  rule: RoutingRule | null; // null for add mode, object for edit mode
  groups: BackendGroup[];
  existingRules: RoutingRule[];
  onClose: () => void;
  onSubmit: (data: RuleFormData) => Promise<{ warnings?: string[] }>;
}

export function AddEditRuleModal({
  isOpen,
  rule,
  groups,
  existingRules,
  onClose,
  onSubmit,
}: AddEditRuleModalProps) {
  const isEditing = Boolean(rule);

  // Initial form values are derived once per mount. The parent remounts this
  // component (via `key`) whenever it opens for a different rule.
  const [initial] = useState(() => {
    if (rule) {
      return {
        name: rule.name,
        priority: rule.priority,
        type: rule.type,
        matchType: rule.match.matchType,
        path: rule.match.path || "/api/",
        headerName: rule.match.header || "x-version",
        headerValue: rule.match.value || "v2",
        host: rule.match.host || "api.example.com",
        targetGroup: rule.targetGroup,
        affinityEnabled: Boolean(rule.affinity?.enabled),
        cookieName: rule.affinity?.cookieName || "LB_AFFINITY",
        ttlSeconds: rule.affinity?.ttlSeconds || 3600,
        canaryEnabled: Boolean(rule.canary?.enabled),
        canaryGroup: rule.canary?.targetGroup || "",
        canaryWeight: rule.canary?.weight ?? 10,
        enabled: rule.enabled,
      };
    }
    // Create mode defaults: pick next priority (max priority + 10)
    const maxPri =
      existingRules.length > 0 ? Math.max(...existingRules.map((r) => r.priority)) : 0;
    return {
      name: "",
      priority: maxPri + 10,
      type: "path" as RouteType,
      matchType: "prefix" as MatchType,
      path: "/api/",
      headerName: "x-version",
      headerValue: "v2",
      host: "api.example.com",
      targetGroup: groups[0]?.name || "default",
      affinityEnabled: false,
      cookieName: "LB_AFFINITY",
      ttlSeconds: 3600,
      canaryEnabled: false,
      canaryGroup: "",
      canaryWeight: 10,
      enabled: true,
    };
  });

  const [name, setName] = useState(initial.name);
  const [priority, setPriority] = useState<number>(initial.priority);
  const [type, setType] = useState<RouteType>(initial.type);
  const [matchType, setMatchType] = useState<MatchType>(initial.matchType);
  const [path, setPath] = useState(initial.path);
  const [headerName, setHeaderName] = useState(initial.headerName);
  const [headerValue, setHeaderValue] = useState(initial.headerValue);
  const [host, setHost] = useState(initial.host);
  const [targetGroup, setTargetGroup] = useState(initial.targetGroup);
  const [affinityEnabled, setAffinityEnabled] = useState(initial.affinityEnabled);
  const [cookieName, setCookieName] = useState(initial.cookieName);
  const [ttlSeconds, setTtlSeconds] = useState(initial.ttlSeconds);
  const [canaryEnabled, setCanaryEnabled] = useState(initial.canaryEnabled);
  const [canaryGroup, setCanaryGroup] = useState(initial.canaryGroup);
  const [canaryWeight, setCanaryWeight] = useState<number>(initial.canaryWeight);
  const [enabled] = useState(initial.enabled);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setWarnings([]);

    // Client-side validations
    if (!name.trim()) {
      setError("Rule name cannot be empty");
      return;
    }

    if (isNaN(priority) || priority < 1 || priority > 10000) {
      setError("Priority must be an integer between 1 and 10000");
      return;
    }

    if (type === "path") {
      if (!path.trim().startsWith("/")) {
        setError("Path match criteria must begin with a leading '/'");
        return;
      }
      if (path.includes("..")) {
        setError("Path traversal sequences ('..') are strictly prohibited");
        return;
      }
    }

    if (type === "header") {
      if (!/^[a-zA-Z0-9_-]+$/.test(headerName.trim())) {
        setError("Invalid header name token. Use alphanumeric, hyphens, or underscores.");
        return;
      }
      if (!headerValue.trim()) {
        setError("Header match value cannot be empty");
        return;
      }
      if (matchType === "regex") {
        try {
          new RegExp(headerValue);
        } catch {
          setError("Malformed regular expression pattern");
          return;
        }
      }
    }

    if (type === "host") {
      if (!host.trim()) {
        setError("Host name cannot be empty");
        return;
      }
    }

    if (canaryEnabled) {
      if (!canaryGroup || canaryGroup === targetGroup) {
        setError("Choose a canary group that differs from the target group");
        return;
      }
      if (!(canaryWeight >= 0 && canaryWeight <= 100)) {
        setError("Canary weight must be between 0 and 100");
        return;
      }
    }

    const payload: RuleFormData = {
      id: rule ? rule.id : undefined,
      name: name.trim(),
      priority,
      enabled,
      type,
      match: {
        matchType,
        path: type === "path" ? path.trim() : undefined,
        header: type === "header" ? headerName.trim().toLowerCase() : undefined,
        value: type === "header" ? headerValue.trim() : undefined,
        host: type === "host" ? host.trim().toLowerCase() : undefined,
      },
      targetGroup,
      affinity: {
        enabled: affinityEnabled,
        cookieName: cookieName.trim() || "LB_AFFINITY",
        ttlSeconds: Number(ttlSeconds) || 3600,
      },
      // Always sent, so editing a rule never silently drops its canary settings
      canary: canaryEnabled
        ? { enabled: true, targetGroup: canaryGroup, weight: canaryWeight }
        : { enabled: false, targetGroup: canaryGroup || null, weight: canaryWeight },
    };

    try {
      setLoading(true);
      const res = await onSubmit(payload);
      if (res.warnings && res.warnings.length > 0) {
        setWarnings(res.warnings);
      } else {
        onClose();
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to save rule";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div
        className="w-full max-w-lg rounded-xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-zinc-100 pb-4 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100">
              <Route className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                {isEditing ? "Edit Routing Rule" : "Create Routing Rule"}
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Configure path, header, or host matching criteria and target cluster.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="mt-4 space-y-4 text-xs">
          {/* Rule Name & Priority */}
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2 space-y-1">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">
                Rule Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. User Profile API"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-hidden dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">
                Priority (#)
              </label>
              <input
                type="number"
                min={1}
                max={10000}
                value={priority}
                onChange={(e) => setPriority(parseInt(e.target.value, 10) || 1)}
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-mono text-zinc-900 focus:border-zinc-900 focus:outline-hidden dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                required
              />
            </div>
          </div>

          {/* Rule Type Tabs */}
          <div className="space-y-1.5">
            <label className="font-medium text-zinc-700 dark:text-zinc-300">
              Matching Engine Type
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(["path", "header", "host"] as RouteType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setType(t);
                    setMatchType(t === "host" ? "exact" : "prefix");
                  }}
                  className={`rounded-lg border px-3 py-2 font-mono text-xs font-semibold capitalize transition-all ${
                    type === t
                      ? "border-zinc-900 bg-zinc-900 text-white dark:border-white dark:bg-white dark:text-zinc-900 shadow-xs"
                      : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
                  }`}
                >
                  {t} Matching
                </button>
              ))}
            </div>
          </div>

          {/* Type-Specific Match Inputs */}
          {type === "path" && (
            <div className="space-y-3 rounded-lg border border-zinc-200 bg-zinc-50/50 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/40">
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="font-medium text-zinc-600 dark:text-zinc-400">
                    Match Mode
                  </label>
                  <select
                    value={matchType}
                    onChange={(e) => setMatchType(e.target.value as MatchType)}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-xs text-zinc-900 focus:outline-hidden dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    <option value="prefix">Prefix (Starts with)</option>
                    <option value="exact">Exact Path Match</option>
                  </select>
                </div>
                <div className="col-span-2 space-y-1">
                  <label className="font-medium text-zinc-600 dark:text-zinc-400">
                    Request Path Pattern
                  </label>
                  <input
                    type="text"
                    value={path}
                    onChange={(e) => setPath(e.target.value)}
                    placeholder="/api/users"
                    className="w-full font-mono rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs text-zinc-900 focus:outline-hidden dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
              </div>
              <p className="text-[11px] text-zinc-400">
                Safe boundary matching prevents partial prefix collisions (e.g. <code>/api/users</code> matches <code>/api/users/profile</code> but excludes <code>/api/users-evil</code>).
              </p>
            </div>
          )}

          {type === "header" && (
            <div className="space-y-3 rounded-lg border border-zinc-200 bg-zinc-50/50 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/40">
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="font-medium text-zinc-600 dark:text-zinc-400">
                    Header Name
                  </label>
                  <input
                    type="text"
                    value={headerName}
                    onChange={(e) => setHeaderName(e.target.value)}
                    placeholder="x-version"
                    className="w-full font-mono rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs text-zinc-900 focus:outline-hidden dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-zinc-600 dark:text-zinc-400">
                    Match Mode
                  </label>
                  <select
                    value={matchType}
                    onChange={(e) => setMatchType(e.target.value as MatchType)}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-xs text-zinc-900 focus:outline-hidden dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    <option value="exact">Exact Value</option>
                    <option value="prefix">Prefix (Starts with)</option>
                    <option value="regex">Regular Expression</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-zinc-600 dark:text-zinc-400">
                    Expected Value
                  </label>
                  <input
                    type="text"
                    value={headerValue}
                    onChange={(e) => setHeaderValue(e.target.value)}
                    placeholder="v2"
                    className="w-full font-mono rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs text-zinc-900 focus:outline-hidden dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
              </div>
            </div>
          )}

          {type === "host" && (
            <div className="space-y-3 rounded-lg border border-zinc-200 bg-zinc-50/50 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/40">
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="font-medium text-zinc-600 dark:text-zinc-400">
                    Match Mode
                  </label>
                  <select
                    value={matchType}
                    onChange={(e) => setMatchType(e.target.value as MatchType)}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-xs text-zinc-900 focus:outline-hidden dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    <option value="exact">Exact Hostname</option>
                    <option value="suffix">Domain Suffix (*.domain)</option>
                  </select>
                </div>
                <div className="col-span-2 space-y-1">
                  <label className="font-medium text-zinc-600 dark:text-zinc-400">
                    Target Hostname
                  </label>
                  <input
                    type="text"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="api.example.com"
                    className="w-full font-mono rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs text-zinc-900 focus:outline-hidden dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Target Backend Group Selector */}
          <div className="space-y-1">
            <label className="font-medium text-zinc-700 dark:text-zinc-300">
              Target Backend Group
            </label>
            <select
              value={targetGroup}
              onChange={(e) => setTargetGroup(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-hidden dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            >
              {groups.map((g) => (
                <option key={g.name} value={g.name}>
                  {g.name} — {g.description} ({g.serverIds.includes("*") ? "All Servers" : g.serverIds.join(", ")})
                </option>
              ))}
            </select>
          </div>

          {/* Sticky Sessions / Session Affinity Card */}
          <div className="space-y-3 rounded-lg border border-amber-200/60 bg-amber-50/40 p-3.5 dark:border-amber-900/40 dark:bg-amber-950/20">
            <div className="flex items-center justify-between">
              <div>
                <span className="font-semibold text-xs text-amber-900 dark:text-amber-200 block">
                  Session Affinity (Sticky Sessions)
                </span>
                <span className="text-[11px] text-amber-700/80 dark:text-amber-300/80">
                  Cryptographically signs cookie using HMAC-SHA256 with automatic node fallback.
                </span>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={affinityEnabled}
                  onChange={(e) => setAffinityEnabled(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-9 h-5 bg-zinc-200 peer-focus:outline-hidden rounded-full peer dark:bg-zinc-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-zinc-600 peer-checked:bg-amber-600"></div>
              </label>
            </div>

            {affinityEnabled && (
              <div className="grid grid-cols-2 gap-3 pt-1 border-t border-amber-200/50 dark:border-amber-900/40">
                <div className="space-y-1">
                  <label className="font-medium text-amber-900 dark:text-amber-200">
                    Cookie Name
                  </label>
                  <input
                    type="text"
                    value={cookieName}
                    onChange={(e) => setCookieName(e.target.value)}
                    placeholder="LB_AFFINITY"
                    className="w-full font-mono rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs text-zinc-900 dark:border-amber-800 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-amber-900 dark:text-amber-200">
                    TTL / Expiration (Seconds)
                  </label>
                  <input
                    type="number"
                    min={60}
                    max={86400 * 30}
                    value={ttlSeconds}
                    onChange={(e) => setTtlSeconds(parseInt(e.target.value, 10) || 3600)}
                    className="w-full font-mono rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs text-zinc-900 dark:border-amber-800 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Canary Release Card */}
          <div className="space-y-3 rounded-lg border border-violet-200/60 bg-violet-50/40 p-3.5 dark:border-violet-900/40 dark:bg-violet-950/20">
            <div className="flex items-center justify-between">
              <div>
                <span className="font-semibold text-xs text-violet-900 dark:text-violet-200 block">
                  Canary Release
                </span>
                <span className="text-[11px] text-violet-700/80 dark:text-violet-300/80">
                  Sends a percentage of this rule&apos;s requests to another group. Falls back to the target group if
                  the canary has no healthy servers.
                </span>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={canaryEnabled}
                  onChange={(e) => {
                    setCanaryEnabled(e.target.checked);
                    if (e.target.checked && !canaryGroup) {
                      setCanaryGroup(groups.find((g) => g.name !== targetGroup)?.name || "");
                    }
                  }}
                  className="sr-only peer"
                />
                <div className="w-9 h-5 bg-zinc-200 peer-focus:outline-hidden rounded-full peer dark:bg-zinc-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-zinc-600 peer-checked:bg-violet-600"></div>
              </label>
            </div>

            {canaryEnabled && (
              <div className="grid grid-cols-2 gap-3 pt-1 border-t border-violet-200/50 dark:border-violet-900/40">
                <div className="space-y-1">
                  <label className="font-medium text-violet-900 dark:text-violet-200">Canary Group</label>
                  <select
                    value={canaryGroup}
                    onChange={(e) => setCanaryGroup(e.target.value)}
                    className="w-full rounded-lg border border-violet-300 bg-white px-3 py-1.5 text-xs text-zinc-900 dark:border-violet-800 dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    {groups
                      .filter((g) => g.name !== targetGroup)
                      .map((g) => (
                        <option key={g.name} value={g.name}>
                          {g.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-violet-900 dark:text-violet-200">
                    Traffic Share: {canaryWeight}%
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={canaryWeight}
                    onChange={(e) => setCanaryWeight(parseInt(e.target.value, 10))}
                    className="w-full accent-violet-600"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Conflict Warnings */}
          {warnings.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                <span>Priority or Criteria Conflict Warning</span>
              </div>
              <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                {warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Error Message */}
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* Form Actions */}
          <div className="flex items-center justify-end gap-2 border-t border-zinc-100 pt-4 dark:border-zinc-800">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              disabled={loading}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={loading}
              className="bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-white dark:hover:bg-zinc-100 dark:text-zinc-900"
            >
              {loading && <Spinner size="sm" className="mr-1.5" />}
              {isEditing ? "Save Rule Changes" : "Create Rule"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
