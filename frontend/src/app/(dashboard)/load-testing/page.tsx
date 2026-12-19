"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  Flame,
  Play,
  Square,
  RefreshCw,
  AlertTriangle,
  Zap,
  Activity,
  Server,
  BarChart2,
  Sliders,
  ChevronDown,
  ChevronUp
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { loadTestService } from "@/lib/api/loadTestService";
import { LoadTestSnapshot } from "@/types/loadTest";

const PRESET_REQUEST_COUNTS = [10, 100, 1000, 10000, 100000];
const PRESET_CONCURRENCIES = [1, 5, 10, 25, 50, 100];

export default function LoadTestingPage() {
  // Form Configuration
  const [totalRequests, setTotalRequests] = useState<number>(100);
  const [customRequests, setCustomRequests] = useState<string>("");
  const [concurrency, setConcurrency] = useState<number>(10);
  const [customConcurrency, setCustomConcurrency] = useState<string>("");
  const [method, setMethod] = useState<string>("GET");
  const [targetPath, setTargetPath] = useState<string>("/api/test");
  const [durationSeconds, setDurationSeconds] = useState<string>("");
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [requestHeaders, setRequestHeaders] = useState<string>("");
  const [requestBody, setRequestBody] = useState<string>("");

  // Test State & Polling
  const [activeSnapshot, setActiveSnapshot] = useState<LoadTestSnapshot | null>(null);
  const [history, setHistory] = useState<LoadTestSnapshot[]>([]);
  const [isStarting, setIsStarting] = useState<boolean>(false);
  const [isStopping, setIsStopping] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmModalOpen, setConfirmModalOpen] = useState<boolean>(false);

  const pollingRef = useRef<NodeJS.Timeout | null>(null);

  // Load past history on mount
  const fetchHistory = useCallback(async () => {
    try {
      const data = await loadTestService.getHistory();
      setHistory(data || []);
      // If there is an active running test, select it
      const running = (data || []).find((t) => t.status === "running");
      if (running) {
        setActiveSnapshot(running);
      }
    } catch {
      // Ignore background history load failures on mount
    }
  }, []);

  // Initial load runs from a timer callback (not synchronously in the effect body)
  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchHistory();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchHistory]);

  // Polling loop for active test
  useEffect(() => {
    if (activeSnapshot?.status === "running") {
      pollingRef.current = setInterval(async () => {
        try {
          const updated = await loadTestService.getTest(activeSnapshot.testId);
          setActiveSnapshot(updated);
          if (updated.status !== "running") {
            clearInterval(pollingRef.current!);
            fetchHistory();
          }
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : "Failed to poll load test";
          console.error(msg);
        }
      }, 500);
    } else {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
      }
    }

    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
  }, [activeSnapshot?.status, activeSnapshot?.testId, fetchHistory]);

  // Request count selection
  const handleSelectCount = (count: number) => {
    setTotalRequests(count);
    setCustomRequests("");
  };

  const handleCustomCountChange = (val: string) => {
    setCustomRequests(val);
    const parsed = parseInt(val, 10);
    if (!isNaN(parsed) && parsed > 0) {
      setTotalRequests(parsed);
    }
  };

  // Concurrency selection
  const handleSelectConcurrency = (c: number) => {
    setConcurrency(c);
    setCustomConcurrency("");
  };

  const handleCustomConcurrencyChange = (val: string) => {
    setCustomConcurrency(val);
    const parsed = parseInt(val, 10);
    if (!isNaN(parsed) && parsed > 0) {
      setConcurrency(parsed);
    }
  };

  // Start test initiator
  const handleStartClick = () => {
    setError(null);
    if (totalRequests <= 0) {
      setError("Please specify a valid number of requests (minimum 1).");
      return;
    }
    if (concurrency <= 0 || concurrency > 500) {
      setError("Concurrency must be between 1 and 500.");
      return;
    }

    // Require confirmation for large tests (>= 10,000)
    if (totalRequests >= 10000) {
      setConfirmModalOpen(true);
    } else {
      executeStart();
    }
  };

  // Execute test request to backend
  const executeStart = async () => {
    setConfirmModalOpen(false);
    setIsStarting(true);
    setError(null);

    let parsedHeaders = {};
    if (requestHeaders.trim()) {
      try {
        parsedHeaders = JSON.parse(requestHeaders);
      } catch {
        setError("Request headers must be a valid JSON object string.");
        setIsStarting(false);
        return;
      }
    }

    let parsedBody = null;
    if (requestBody.trim()) {
      try {
        parsedBody = JSON.parse(requestBody);
      } catch {
        parsedBody = requestBody;
      }
    }

    try {
      const snapshot = await loadTestService.startTest({
        totalRequests,
        concurrency,
        method,
        targetPath: targetPath.trim() || "/api/test",
        headers: parsedHeaders,
        body: parsedBody,
        durationSeconds: durationSeconds ? parseInt(durationSeconds, 10) : null
      });

      setActiveSnapshot(snapshot);
      fetchHistory();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to start load test";
      setError(msg);
    } finally {
      setIsStarting(false);
    }
  };

  // Stop test handler
  const handleStop = async () => {
    if (!activeSnapshot) return;
    setIsStopping(true);
    try {
      const stopped = await loadTestService.stopTest(activeSnapshot.testId);
      setActiveSnapshot(stopped);
      fetchHistory();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to stop load test";
      setError(msg);
    } finally {
      setIsStopping(false);
    }
  };

  const isRunning = activeSnapshot?.status === "running";
  const progressPercent = activeSnapshot?.progress?.percentComplete || 0;
  const metrics = activeSnapshot?.metrics;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Controlled Load Testing Engine
            </h2>
            <Badge variant="default">Node.js Native HTTP</Badge>
          </div>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Generate controlled, memory-bounded concurrent HTTP traffic to benchmark load balancer throughput, latency percentiles, and backend distribution.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={fetchHistory}
          className="self-start sm:self-auto"
        >
          <RefreshCw className="h-4 w-4" />
          Refresh History
        </Button>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="flex items-start justify-between rounded-xl border border-rose-200 bg-rose-50/80 p-4 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          <div className="flex items-center gap-3">
            <AlertTriangle className="h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{error}</span>
          </div>
          <button
            onClick={() => setError(null)}
            className="text-rose-600 hover:text-rose-800 dark:text-rose-400 cursor-pointer text-xs underline ml-4"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Grid: Config Form & Active Test Monitor */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Configuration Controls */}
        <div className="lg:col-span-5 space-y-6">
          <Card className="border-zinc-200 dark:border-zinc-800 shadow-sm">
            <CardHeader>
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-orange-100 text-orange-600 dark:bg-orange-950/60 dark:text-orange-400">
                  <Flame className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-base font-semibold">Test Configuration</CardTitle>
                  <CardDescription className="text-xs">
                    Configure volume, concurrency, and target options
                  </CardDescription>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-5 pt-0">
              {/* Request Volume Presets */}
              <div className="space-y-2">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Total Request Volume
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {PRESET_REQUEST_COUNTS.map((count) => {
                    const isSelected = totalRequests === count && !customRequests;
                    return (
                      <button
                        key={count}
                        type="button"
                        disabled={isRunning}
                        onClick={() => handleSelectCount(count)}
                        className={`rounded-lg border px-3 py-2 text-xs font-medium transition-all cursor-pointer ${
                          isSelected
                            ? "border-orange-500 bg-orange-50 font-semibold text-orange-700 dark:border-orange-600 dark:bg-orange-950/50 dark:text-orange-300"
                            : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800/80"
                        } disabled:opacity-50 disabled:cursor-not-allowed`}
                      >
                        {count.toLocaleString()} reqs
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2">
                  <input
                    type="number"
                    disabled={isRunning}
                    placeholder="Or enter custom count (e.g. 5000)"
                    value={customRequests}
                    onChange={(e) => handleCustomCountChange(e.target.value)}
                    className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-800 placeholder-zinc-400 focus:border-orange-500 focus:outline-hidden dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 disabled:opacity-50"
                  />
                </div>
              </div>

              {/* Concurrency Presets */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Concurrency Level (In-flight Sockets)
                  </label>
                  <span className="font-mono text-xs font-semibold text-orange-600 dark:text-orange-400">
                    {concurrency} workers
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-1.5">
                  {PRESET_CONCURRENCIES.map((c) => {
                    const isSelected = concurrency === c && !customConcurrency;
                    return (
                      <button
                        key={c}
                        type="button"
                        disabled={isRunning}
                        onClick={() => handleSelectConcurrency(c)}
                        className={`rounded-lg border py-1.5 text-xs font-medium transition-all cursor-pointer ${
                          isSelected
                            ? "border-orange-500 bg-orange-50 font-semibold text-orange-700 dark:border-orange-600 dark:bg-orange-950/50 dark:text-orange-300"
                            : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                        } disabled:opacity-50 disabled:cursor-not-allowed`}
                      >
                        {c}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="number"
                  disabled={isRunning}
                  placeholder="Custom concurrency (1-500)"
                  value={customConcurrency}
                  onChange={(e) => handleCustomConcurrencyChange(e.target.value)}
                  className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-800 placeholder-zinc-400 focus:border-orange-500 focus:outline-hidden dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 disabled:opacity-50"
                />
              </div>

              {/* Method & Target Path */}
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    HTTP Method
                  </label>
                  <select
                    disabled={isRunning}
                    value={method}
                    onChange={(e) => setMethod(e.target.value)}
                    className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-800 focus:border-orange-500 focus:outline-hidden dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 disabled:opacity-50"
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                    <option value="PUT">PUT</option>
                    <option value="DELETE">DELETE</option>
                  </select>
                </div>

                <div className="col-span-2 space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Target Path
                  </label>
                  <input
                    type="text"
                    disabled={isRunning}
                    value={targetPath}
                    onChange={(e) => setTargetPath(e.target.value)}
                    placeholder="/api/test"
                    className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-mono text-zinc-800 focus:border-orange-500 focus:outline-hidden dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 disabled:opacity-50"
                  />
                </div>
              </div>

              {/* Advanced Options Accordion */}
              <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800/80">
                <button
                  type="button"
                  onClick={() => setShowAdvanced(!showAdvanced)}
                  className="flex items-center justify-between w-full text-xs font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200 cursor-pointer py-1"
                >
                  <span className="flex items-center gap-1.5">
                    <Sliders className="h-3.5 w-3.5 text-zinc-400" />
                    Advanced Request Settings
                  </span>
                  {showAdvanced ? (
                    <ChevronUp className="h-4 w-4 text-zinc-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-zinc-400" />
                  )}
                </button>

                {showAdvanced && (
                  <div className="space-y-3 pt-3">
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                        Max Duration (Seconds cutoff, optional)
                      </label>
                      <input
                        type="number"
                        disabled={isRunning}
                        placeholder="e.g. 30"
                        value={durationSeconds}
                        onChange={(e) => setDurationSeconds(e.target.value)}
                        className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 disabled:opacity-50"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                        Custom JSON Headers (optional)
                      </label>
                      <textarea
                        disabled={isRunning}
                        rows={2}
                        placeholder='{"x-custom-header": "test-val"}'
                        value={requestHeaders}
                        onChange={(e) => setRequestHeaders(e.target.value)}
                        className="w-full font-mono text-[11px] rounded-lg border border-zinc-200 bg-white p-2 text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 disabled:opacity-50"
                      />
                    </div>

                    {(method === "POST" || method === "PUT") && (
                      <div className="space-y-1.5">
                        <label className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                          Request Body (JSON or text)
                        </label>
                        <textarea
                          disabled={isRunning}
                          rows={3}
                          placeholder='{"payload": "benchmark"}'
                          value={requestBody}
                          onChange={(e) => setRequestBody(e.target.value)}
                          className="w-full font-mono text-[11px] rounded-lg border border-zinc-200 bg-white p-2 text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 disabled:opacity-50"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="pt-2 flex items-center gap-3">
                {!isRunning ? (
                  <Button
                    variant="primary"
                    size="md"
                    onClick={handleStartClick}
                    disabled={isStarting}
                    className="flex-1 gap-2 bg-orange-600 hover:bg-orange-700 text-white"
                  >
                    <Play className="h-4 w-4" />
                    {isStarting ? "Starting Test..." : `Start Test (${totalRequests.toLocaleString()} reqs)`}
                  </Button>
                ) : (
                  <Button
                    variant="danger"
                    size="md"
                    onClick={handleStop}
                    disabled={isStopping}
                    className="flex-1 gap-2"
                  >
                    <Square className="h-4 w-4 fill-current" />
                    {isStopping ? "Halting Execution..." : "Stop Test Immediately"}
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Engine Architectural Note */}
          <Card className="border-zinc-200 dark:border-zinc-800 text-xs">
            <CardContent className="p-4 space-y-2 text-zinc-600 dark:text-zinc-400">
              <div className="flex items-center gap-2 font-medium text-zinc-800 dark:text-zinc-200">
                <Zap className="h-4 w-4 text-orange-500" />
                Backend-Driven Execution Architecture
              </div>
              <p className="leading-relaxed">
                Requests are generated by a controlled Node.js worker pool on the backend server with persistent <code>http.Agent</code> sockets, avoiding browser thread blocking, socket limits, and GC skew.
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Live Telemetry, Progress & Results */}
        <div className="lg:col-span-7 space-y-6">
          {activeSnapshot ? (
            <>
              {/* Progress & Status Card */}
              <Card className="border-zinc-200 dark:border-zinc-800 shadow-sm">
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <CardTitle className="text-base font-semibold">
                          Load Test: <code className="text-xs font-mono">{activeSnapshot.testId}</code>
                        </CardTitle>
                        {activeSnapshot.status === "running" && (
                          <span className="flex items-center gap-1.5 text-xs text-orange-600 font-medium">
                            <span className="h-2 w-2 rounded-full bg-orange-500 animate-pulse" />
                            Executing
                          </span>
                        )}
                        {activeSnapshot.status === "completed" && (
                          <Badge variant="success">Completed</Badge>
                        )}
                        {activeSnapshot.status === "stopped" && (
                          <Badge variant="warning">Stopped ({activeSnapshot.stopReason || "Aborted"})</Badge>
                        )}
                      </div>
                      <CardDescription className="text-xs mt-1">
                        Targeting <code>{activeSnapshot.config.method} {activeSnapshot.config.targetPath}</code> with {activeSnapshot.config.concurrency} concurrent sockets
                      </CardDescription>
                    </div>

                    {isRunning && (
                      <Button variant="danger" size="sm" onClick={handleStop} disabled={isStopping}>
                        <Square className="h-3.5 w-3.5 fill-current" />
                        Stop
                      </Button>
                    )}
                  </div>
                </CardHeader>

                <CardContent className="space-y-4 pt-0">
                  {/* Progress Bar */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-400">
                      <span>Progress: {progressPercent}%</span>
                      <span>
                        {activeSnapshot.progress.completedRequests.toLocaleString()} /{" "}
                        {activeSnapshot.progress.totalRequests.toLocaleString()} reqs
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                      <div
                        className={`h-full transition-all duration-300 ${
                          activeSnapshot.status === "completed"
                            ? "bg-emerald-500"
                            : activeSnapshot.status === "stopped"
                            ? "bg-amber-500"
                            : "bg-orange-500"
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, progressPercent))}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-zinc-400">
                      <span>Elapsed: {(activeSnapshot.progress.elapsedTimeMs / 1000).toFixed(1)}s</span>
                      {isRunning && activeSnapshot.progress.estimatedRemainingTimeMs > 0 && (
                        <span>ETA: {(activeSnapshot.progress.estimatedRemainingTimeMs / 1000).toFixed(1)}s</span>
                      )}
                    </div>
                  </div>

                  {/* Primary Metrics Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                    <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800/60 dark:bg-zinc-900/40">
                      <span className="text-[11px] text-zinc-400 block">Throughput</span>
                      <span className="text-lg font-bold font-mono text-zinc-900 dark:text-zinc-100">
                        {metrics?.requestsPerSecond.toLocaleString() || 0}
                      </span>
                      <span className="text-[10px] text-zinc-400 block">reqs / sec</span>
                    </div>

                    <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800/60 dark:bg-zinc-900/40">
                      <span className="text-[11px] text-zinc-400 block">Avg Latency</span>
                      <span className="text-lg font-bold font-mono text-zinc-900 dark:text-zinc-100">
                        {metrics?.averageLatencyMs || 0}
                      </span>
                      <span className="text-[10px] text-zinc-400 block">milliseconds</span>
                    </div>

                    <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800/60 dark:bg-zinc-900/40">
                      <span className="text-[11px] text-zinc-400 block">Successful</span>
                      <span className="text-lg font-bold font-mono text-emerald-600 dark:text-emerald-400">
                        {metrics?.successfulRequests.toLocaleString() || 0}
                      </span>
                      <span className="text-[10px] text-zinc-400 block">
                        {metrics && metrics.completedRequests > 0
                          ? `${((metrics.successfulRequests / metrics.completedRequests) * 100).toFixed(1)}%`
                          : "0%"}
                      </span>
                    </div>

                    <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800/60 dark:bg-zinc-900/40">
                      <span className="text-[11px] text-zinc-400 block">Failed / Errors</span>
                      <span className={`text-lg font-bold font-mono ${metrics && metrics.failedRequests > 0 ? "text-rose-600 dark:text-rose-400" : "text-zinc-700 dark:text-zinc-300"}`}>
                        {metrics?.failedRequests.toLocaleString() || 0}
                      </span>
                      <span className="text-[10px] text-zinc-400 block">
                        Timeouts: {metrics?.timeoutCount || 0}
                      </span>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Latency Percentiles Card */}
              {metrics && (
                <Card className="border-zinc-200 dark:border-zinc-800 shadow-sm">
                  <CardHeader>
                    <div className="flex items-center gap-2">
                      <Activity className="h-4 w-4 text-blue-500" />
                      <CardTitle className="text-sm font-semibold">Latency Distribution & Percentiles</CardTitle>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-0">
                    <div className="grid grid-cols-5 gap-2 text-center">
                      <div className="rounded-lg border border-zinc-100 bg-zinc-50 p-2.5 dark:border-zinc-800/80 dark:bg-zinc-900/40">
                        <span className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wide block">Min</span>
                        <span className="font-mono text-sm font-bold text-zinc-800 dark:text-zinc-200">
                          {metrics.minLatencyMs}ms
                        </span>
                      </div>
                      <div className="rounded-lg border border-blue-100 bg-blue-50/50 p-2.5 dark:border-blue-900/40 dark:bg-blue-950/20">
                        <span className="text-[10px] font-semibold text-blue-500 uppercase tracking-wide block">p50 (Median)</span>
                        <span className="font-mono text-sm font-bold text-blue-700 dark:text-blue-300">
                          {metrics.p50LatencyMs}ms
                        </span>
                      </div>
                      <div className="rounded-lg border border-purple-100 bg-purple-50/50 p-2.5 dark:border-purple-900/40 dark:bg-purple-950/20">
                        <span className="text-[10px] font-semibold text-purple-500 uppercase tracking-wide block">p95</span>
                        <span className="font-mono text-sm font-bold text-purple-700 dark:text-purple-300">
                          {metrics.p95LatencyMs}ms
                        </span>
                      </div>
                      <div className="rounded-lg border border-orange-100 bg-orange-50/50 p-2.5 dark:border-orange-900/40 dark:bg-orange-950/20">
                        <span className="text-[10px] font-semibold text-orange-500 uppercase tracking-wide block">p99</span>
                        <span className="font-mono text-sm font-bold text-orange-700 dark:text-orange-300">
                          {metrics.p99LatencyMs}ms
                        </span>
                      </div>
                      <div className="rounded-lg border border-zinc-100 bg-zinc-50 p-2.5 dark:border-zinc-800/80 dark:bg-zinc-900/40">
                        <span className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wide block">Max</span>
                        <span className="font-mono text-sm font-bold text-zinc-800 dark:text-zinc-200">
                          {metrics.maxLatencyMs}ms
                        </span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}

              {/* Backend Traffic Split & Status Codes */}
              {metrics && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Backend Distribution */}
                  <Card className="border-zinc-200 dark:border-zinc-800 shadow-sm">
                    <CardHeader className="pb-3">
                      <div className="flex items-center gap-2">
                        <Server className="h-4 w-4 text-emerald-500" />
                        <CardTitle className="text-xs font-semibold">Backend Node Distribution</CardTitle>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-2 pt-0">
                      {Object.keys(metrics.backendDistribution).length === 0 ? (
                        <p className="text-xs text-zinc-400">No backend responses recorded yet.</p>
                      ) : (
                        Object.entries(metrics.backendDistribution).map(([server, count]) => {
                          const pct =
                            metrics.completedRequests > 0
                              ? ((count / metrics.completedRequests) * 100).toFixed(1)
                              : "0";
                          return (
                            <div key={server} className="space-y-1">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-mono font-medium">{server}</span>
                                <span className="text-zinc-500 dark:text-zinc-400 font-mono">
                                  {count.toLocaleString()} reqs ({pct}%)
                                </span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                                <div
                                  className="h-full bg-emerald-500"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })
                      )}
                    </CardContent>
                  </Card>

                  {/* HTTP Status Code & Error Breakdown */}
                  <Card className="border-zinc-200 dark:border-zinc-800 shadow-sm">
                    <CardHeader className="pb-3">
                      <div className="flex items-center gap-2">
                        <BarChart2 className="h-4 w-4 text-indigo-500" />
                        <CardTitle className="text-xs font-semibold">HTTP Status Breakdown</CardTitle>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-2 pt-0">
                      {Object.keys(metrics.statusDistribution).length === 0 &&
                      Object.keys(metrics.errorBreakdown).length === 0 ? (
                        <p className="text-xs text-zinc-400">No statuses recorded yet.</p>
                      ) : (
                        <>
                          {Object.entries(metrics.statusDistribution).map(([code, count]) => (
                            <div
                              key={code}
                              className="flex items-center justify-between rounded-md border border-zinc-100 bg-zinc-50/70 px-3 py-1.5 text-xs dark:border-zinc-800/60 dark:bg-zinc-900/40"
                            >
                              <span className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">
                                HTTP {code}
                              </span>
                              <span className="font-mono text-zinc-500 dark:text-zinc-400">
                                {count.toLocaleString()}
                              </span>
                            </div>
                          ))}
                          {Object.entries(metrics.errorBreakdown).map(([errKey, count]) => (
                            <div
                              key={errKey}
                              className="flex items-center justify-between rounded-md border border-rose-100 bg-rose-50/50 px-3 py-1.5 text-xs text-rose-700 dark:border-rose-900/40 dark:bg-rose-950/20 dark:text-rose-300"
                            >
                              <span className="font-mono truncate max-w-[200px]">{errKey}</span>
                              <span className="font-mono">{count.toLocaleString()}</span>
                            </div>
                          ))}
                        </>
                      )}
                    </CardContent>
                  </Card>
                </div>
              )}
            </>
          ) : (
            <Card className="border-dashed border-zinc-300 dark:border-zinc-800 p-12 text-center">
              <div className="flex flex-col items-center justify-center space-y-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-orange-100 text-orange-600 dark:bg-orange-950/50 dark:text-orange-400">
                  <Flame className="h-6 w-6" />
                </div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Ready to Benchmark
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md">
                  Select a request volume preset and concurrency level from the left to begin generating controlled traffic through your load balancer.
                </p>
              </div>
            </Card>
          )}
        </div>
      </div>

      {/* Historical Test Runs Table */}
      <Card className="border-zinc-200 dark:border-zinc-800">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base font-semibold">Load Test History</CardTitle>
              <CardDescription className="text-xs">
                Review recent benchmarking runs and performance outcomes
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          {history.length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-400">No previous load test executions found.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-200 text-zinc-400 dark:border-zinc-800">
                    <th className="py-2.5 px-3 font-medium">Test ID</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-3 font-medium">Target</th>
                    <th className="py-2.5 px-3 font-medium">Volume</th>
                    <th className="py-2.5 px-3 font-medium">Concurrency</th>
                    <th className="py-2.5 px-3 font-medium">RPS</th>
                    <th className="py-2.5 px-3 font-medium">Avg Latency</th>
                    <th className="py-2.5 px-3 font-medium">p95 Latency</th>
                    <th className="py-2.5 px-3 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60 font-mono">
                  {history.map((run) => (
                    <tr
                      key={run.testId}
                      className={`hover:bg-zinc-50 dark:hover:bg-zinc-900/50 ${
                        activeSnapshot?.testId === run.testId ? "bg-orange-50/40 dark:bg-orange-950/20" : ""
                      }`}
                    >
                      <td className="py-2.5 px-3 font-semibold text-zinc-800 dark:text-zinc-200">
                        {run.testId}
                      </td>
                      <td className="py-2.5 px-3">
                        {run.status === "completed" && <Badge variant="success">Completed</Badge>}
                        {run.status === "running" && <Badge variant="warning">Running</Badge>}
                        {run.status === "stopped" && <Badge variant="default">Stopped</Badge>}
                        {run.status === "failed" && <Badge variant="danger">Failed</Badge>}
                      </td>
                      <td className="py-2.5 px-3 text-zinc-600 dark:text-zinc-400">
                        {run.config.method} {run.config.targetPath}
                      </td>
                      <td className="py-2.5 px-3">
                        {run.metrics.completedRequests} / {run.config.totalRequests}
                      </td>
                      <td className="py-2.5 px-3">{run.config.concurrency}</td>
                      <td className="py-2.5 px-3 font-semibold text-zinc-900 dark:text-zinc-100">
                        {run.metrics.requestsPerSecond}
                      </td>
                      <td className="py-2.5 px-3">{run.metrics.averageLatencyMs}ms</td>
                      <td className="py-2.5 px-3">{run.metrics.p95LatencyMs}ms</td>
                      <td className="py-2.5 px-3 font-sans">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setActiveSnapshot(run)}
                          className="h-7 px-2 text-[11px]"
                        >
                          View Details
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Confirmation Modal for Large Volume Benchmarks */}
      <ConfirmModal
        isOpen={confirmModalOpen}
        title="Confirm High-Volume Benchmark"
        message={`You are about to launch a high-volume load test of ${totalRequests.toLocaleString()} requests with concurrency ${concurrency}. This will actively utilize local network sockets and proxy resources. Are you sure you wish to proceed?`}
        confirmText="Launch Benchmark"
        cancelText="Cancel"
        variant="primary"
        isLoading={isStarting}
        onConfirm={executeStart}
        onCancel={() => setConfirmModalOpen(false)}
      />
    </div>
  );
}
