"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Cpu,
  Layers,
  Shuffle,
  BarChart3,
  Activity,
  Gauge,
  Hash,
  Disc,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Clock,
  ArrowRight,
  Info,
  Sparkles,
  Sliders
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Spinner } from "@/components/ui/Spinner";
import { algorithmService } from "@/lib/api/algorithmService";
import { AlgorithmInfo } from "@/types/algorithm";

// Strategy visual metadata and complexity mapping
interface StrategyMeta {
  icon: React.ComponentType<{ className?: string }>;
  tag: string;
  category: "Stateless" | "Weight-Aware" | "State-Aware" | "Hash-Based";
  timeComplexity: string;
  spaceComplexity: string;
}

const STRATEGY_METADATA: Record<string, StrategyMeta> = {
  "round-robin": {
    icon: Cpu,
    tag: "Deterministic Modulo",
    category: "Stateless",
    timeComplexity: "O(1)",
    spaceComplexity: "O(1)",
  },
  "weighted-round-robin": {
    icon: Layers,
    tag: "Smooth Interleaved",
    category: "Weight-Aware",
    timeComplexity: "O(N)",
    spaceComplexity: "O(N)",
  },
  "random": {
    icon: Shuffle,
    tag: "Uniform Random",
    category: "Stateless",
    timeComplexity: "O(1)",
    spaceComplexity: "O(1)",
  },
  "weighted-random": {
    icon: BarChart3,
    tag: "Cumulative Probability",
    category: "Weight-Aware",
    timeComplexity: "O(N)",
    spaceComplexity: "O(1)",
  },
  "least-connections": {
    icon: Activity,
    tag: "Active Concurrency",
    category: "State-Aware",
    timeComplexity: "O(N)",
    spaceComplexity: "O(1)",
  },
  "weighted-least-connections": {
    icon: Gauge,
    tag: "Concurrency-to-Capacity",
    category: "State-Aware",
    timeComplexity: "O(N)",
    spaceComplexity: "O(1)",
  },
  "ip-hash": {
    icon: Hash,
    tag: "Client Session Affinity",
    category: "Hash-Based",
    timeComplexity: "O(1)",
    spaceComplexity: "O(1)",
  },
  "consistent-hashing": {
    icon: Disc,
    tag: "Virtual Node Ring",
    category: "Hash-Based",
    timeComplexity: "O(log(N * V))",
    spaceComplexity: "O(N * V)",
  },
};

export default function AlgorithmsPage() {
  const [activeAlgorithm, setActiveAlgorithm] = useState<string>("round-robin");
  const [algorithms, setAlgorithms] = useState<AlgorithmInfo[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  // Switch confirmation state
  const [targetAlgorithm, setTargetAlgorithm] = useState<AlgorithmInfo | null>(null);
  const [isSwitching, setIsSwitching] = useState<boolean>(false);

  // Fetch algorithm configuration from backend
  const fetchConfig = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setRefreshing(true);
    setError(null);

    try {
      const data = await algorithmService.getAlgorithmConfig();
      setActiveAlgorithm(data.activeAlgorithm);
      setAlgorithms(data.supportedAlgorithms || []);
      setLastUpdated(new Date());
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load algorithm configuration";
      setError(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Initial load runs from a timer callback (not synchronously in the effect body)
  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchConfig();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchConfig]);

  // Execute algorithm switch
  const handleConfirmSwitch = async () => {
    if (!targetAlgorithm) return;

    setIsSwitching(true);
    setError(null);
    setSuccessBanner(null);

    try {
      const result = await algorithmService.setAlgorithm(targetAlgorithm.id);
      setActiveAlgorithm(result.activeAlgorithm);
      setSuccessBanner(
        `Successfully switched load-balancing strategy to "${result.name}". Future incoming requests will be routed using this algorithm.`
      );
      setTargetAlgorithm(null);
      setLastUpdated(new Date());
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to switch algorithm";
      setError(msg);
      setTargetAlgorithm(null);
    } finally {
      setIsSwitching(false);
    }
  };

  const activeStrategyObj = algorithms.find((a) => a.id === activeAlgorithm);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Load Balancing Algorithms
            </h2>
            <Badge variant="default">8 Strategies Available</Badge>
          </div>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Inspect mathematical models, complexities, and switch traffic routing strategies at runtime without restarting the balancer.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {lastUpdated && (
            <span className="flex items-center gap-1.5 text-xs text-zinc-400 dark:text-zinc-500">
              <Clock className="h-3.5 w-3.5" />
              {lastUpdated.toLocaleTimeString()}
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchConfig(true)}
            disabled={loading || refreshing}
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Notifications */}
      {successBanner && (
        <div className="flex items-start justify-between rounded-xl border border-emerald-200 bg-emerald-50/80 p-4 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>{successBanner}</span>
          </div>
          <button
            onClick={() => setSuccessBanner(null)}
            className="text-emerald-600 hover:text-emerald-800 dark:text-emerald-400 cursor-pointer text-xs underline ml-4 shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-start justify-between rounded-xl border border-rose-200 bg-rose-50/80 p-4 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          <div className="flex items-center gap-3">
            <AlertCircle className="h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{error}</span>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchConfig(true)}
            className="ml-4 shrink-0"
          >
            Retry
          </Button>
        </div>
      )}

      {/* Active Algorithm Banner */}
      {activeStrategyObj && (
        <Card className="border-blue-200 bg-linear-to-r from-blue-50/70 via-indigo-50/40 to-white dark:border-blue-900/50 dark:from-blue-950/30 dark:via-indigo-950/20 dark:to-zinc-900">
          <CardContent className="p-6">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="flex items-start gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-md shadow-blue-500/20 dark:bg-blue-500">
                  <Sparkles className="h-6 w-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold tracking-wide uppercase text-blue-600 dark:text-blue-400">
                      Currently Active Strategy
                    </span>
                    <Badge variant="success">Active in Production</Badge>
                  </div>
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-zinc-100">
                    {activeStrategyObj.name}
                  </h3>
                  <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300 max-w-2xl">
                    {activeStrategyObj.description}
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <div className="rounded-lg border border-blue-100 bg-white/80 px-4 py-2 text-xs dark:border-blue-900/40 dark:bg-zinc-800/80">
                  <span className="text-zinc-400 dark:text-zinc-500 block">Selection Model</span>
                  <span className="font-mono font-medium text-zinc-800 dark:text-zinc-200">
                    {STRATEGY_METADATA[activeStrategyObj.id]?.tag || "Dynamic"}
                  </span>
                </div>
                <div className="rounded-lg border border-blue-100 bg-white/80 px-4 py-2 text-xs dark:border-blue-900/40 dark:bg-zinc-800/80">
                  <span className="text-zinc-400 dark:text-zinc-500 block">Time Complexity</span>
                  <span className="font-mono font-medium text-zinc-800 dark:text-zinc-200">
                    {STRATEGY_METADATA[activeStrategyObj.id]?.timeComplexity || "O(1)"}
                  </span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Loading State */}
      {loading && (
        <div className="flex flex-col items-center justify-center py-20">
          <Spinner size="lg" className="text-blue-600" />
          <p className="mt-4 text-sm text-zinc-500 dark:text-zinc-400">
            Loading algorithm registry and runtime state...
          </p>
        </div>
      )}

      {/* Algorithm Cards Grid */}
      {!loading && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {algorithms.map((strategy) => {
            const meta = STRATEGY_METADATA[strategy.id] || {
              icon: Cpu,
              tag: "General",
              category: "Stateless",
              timeComplexity: "O(1)",
              spaceComplexity: "O(1)",
            };
            const IconComponent = meta.icon;
            const isActive = strategy.id === activeAlgorithm;

            return (
              <Card
                key={strategy.id}
                className={`transition-all duration-200 flex flex-col justify-between ${
                  isActive
                    ? "ring-2 ring-emerald-500/80 shadow-md border-emerald-200 dark:border-emerald-800/60 dark:ring-emerald-500/50"
                    : "hover:border-zinc-300 dark:hover:border-zinc-700"
                }`}
              >
                <div>
                  <CardHeader>
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <div
                          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                            isActive
                              ? "bg-emerald-100 text-emerald-600 dark:bg-emerald-950/70 dark:text-emerald-400"
                              : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                          }`}
                        >
                          <IconComponent className="h-5 w-5" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <CardTitle className="text-base font-semibold">
                              {strategy.name}
                            </CardTitle>
                          </div>
                          <CardDescription className="text-xs">
                            {meta.tag} • {meta.category}
                          </CardDescription>
                        </div>
                      </div>

                      {isActive ? (
                        <Badge variant="success">Active</Badge>
                      ) : (
                        <Badge variant="outline">Inactive</Badge>
                      )}
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-4 pt-0">
                    <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {strategy.description}
                    </p>

                    {/* Formula / Working Principle */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                        <span className="font-medium">Working Principle & Formula</span>
                        <span className="font-mono text-[11px] text-zinc-400">
                          {meta.timeComplexity} Time / {meta.spaceComplexity} Space
                        </span>
                      </div>
                      <div className="rounded-lg bg-zinc-900 p-3 font-mono text-xs text-zinc-200 dark:bg-zinc-950 overflow-x-auto border border-zinc-800">
                        <code>{strategy.formula}</code>
                      </div>
                    </div>

                    {/* Best Workload Fit */}
                    <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3 text-xs dark:border-zinc-800/60 dark:bg-zinc-900/40 space-y-1">
                      <div className="flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
                        <Info className="h-3.5 w-3.5 text-blue-500" />
                        Ideal Workload Fit
                      </div>
                      <p className="text-zinc-500 dark:text-zinc-400 leading-normal">
                        {strategy.workloadFit}
                      </p>
                    </div>
                  </CardContent>
                </div>

                {/* Footer Action */}
                <div className="border-t border-zinc-100 p-4 dark:border-zinc-800/80 bg-zinc-50/40 dark:bg-zinc-900/20 rounded-b-xl flex items-center justify-between">
                  <span className="text-xs text-zinc-400 dark:text-zinc-500">
                    ID: <code className="font-mono text-[11px]">{strategy.id}</code>
                  </span>

                  {isActive ? (
                    <Button variant="outline" size="sm" disabled className="gap-1.5 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Active Strategy
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => setTargetAlgorithm(strategy)}
                      className="gap-1.5"
                    >
                      Switch to Strategy
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Global Configuration Notes Card */}
      <Card className="border-zinc-200 dark:border-zinc-800">
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
              <Sliders className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm font-semibold">Algorithm Configuration Notes</CardTitle>
              <CardDescription className="text-xs">
                How backend parameters interact with active strategies
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 text-xs text-zinc-600 dark:text-zinc-400 pt-0">
          <ul className="list-disc list-inside space-y-1.5">
            <li>
              <strong>Server Weights:</strong> Weights configured in the <em>Servers</em> tab directly calibrate ratio distribution for <strong>Weighted Round Robin</strong> (Smooth Interleaving), <strong>Weighted Random</strong> (cumulative weight slices), and <strong>Weighted Least Connections</strong> (concurrency normalized to capacity).
            </li>
            <li>
              <strong>Health & Enablement Isolation:</strong> All strategies strictly pull from the eligible server pool (<code>healthy === true &amp;&amp; enabled === true</code>). Unhealthy or disabled instances are instantly omitted from rotation without ring corruption or calculation skew.
            </li>
            <li>
              <strong>Zero-Downtime Hot Switching:</strong> Algorithm state switches atomically in memory on the Express proxy thread with zero packet loss or connection drops.
            </li>
            <li>
              <strong>Virtual Node Ring:</strong> Consistent Hashing allocates 160 virtual replicas per server across a 32-bit FNV-1a hash ring, guaranteeing deterministic hashing and minimal re-mapping during server scaling.
            </li>
          </ul>
        </CardContent>
      </Card>

      {/* Switch Confirmation Modal */}
      <ConfirmModal
        isOpen={targetAlgorithm !== null}
        title="Confirm Algorithm Switch"
        message={`Are you sure you want to switch the active load-balancing algorithm to "${targetAlgorithm?.name}"? All subsequent HTTP proxy requests will immediately be distributed according to this new strategy.`}
        confirmText="Confirm Switch"
        cancelText="Cancel"
        variant="primary"
        isLoading={isSwitching}
        onConfirm={handleConfirmSwitch}
        onCancel={() => setTargetAlgorithm(null)}
      />
    </div>
  );
}
