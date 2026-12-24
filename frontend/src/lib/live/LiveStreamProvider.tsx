"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { LoadBalancerOverview } from "@/types/dashboard";
import type { BackendServer } from "@/types/server";
import type { LoadBalancerMetrics } from "@/types/metrics";
import type { PaginatedRequests } from "@/types/request";
import type { ClusterEvent, ClusterInfo, RateLimitStatus } from "@/types/cluster";
import type { LoadTestSnapshot } from "@/types/loadTest";
import { verifySession } from "@/lib/auth/SessionProvider";

/** Failed stream connections in a row before falling back to polling. */
export const POLL_AFTER_FAILURES = 3;
export const POLL_INTERVAL_MS = 5000;

/** Topics pushed by the load balancer's GET /api/dashboard/stream (Server-Sent Events). */
export interface LiveTopics {
  overview: LoadBalancerOverview;
  servers: BackendServer[];
  metrics: LoadBalancerMetrics;
  requests: PaginatedRequests;
  events: ClusterEvent[];
  cluster: ClusterInfo;
  rate_limit: RateLimitStatus;
  load_test: LoadTestSnapshot | null;
}
export type LiveTopic = keyof LiveTopics;
const TOPICS: LiveTopic[] = ["overview", "servers", "metrics", "requests", "events", "cluster", "rate_limit", "load_test"];

interface Entry<T> {
  data: T;
  at: number;
}
type TopicState = { [K in LiveTopic]?: Entry<LiveTopics[K]> };

interface LiveState {
  connected: boolean;
  /** The stream failed at least once since the page loaded (EventSource keeps retrying). */
  interrupted: boolean;
  /** "polling" while the stream keeps failing and snapshots are fetched instead. */
  mode: "stream" | "polling";
  topics: TopicState;
}

const INITIAL: LiveState = { connected: false, interrupted: false, mode: "stream", topics: {} };
const LiveContext = createContext<LiveState>(INITIAL);

/**
 * One shared EventSource for the whole dashboard. Replaces per-page polling: every page
 * reads the topics it needs from here, and the load balancer only sends a topic when it
 * changed. EventSource reconnects by itself, and each (re)connect starts with a full
 * snapshot, so no page ever shows stale data after an outage.
 */
export function LiveStreamProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<LiveState>(INITIAL);

  useEffect(() => {
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let backoffMs = 2000;
    let failures = 0;
    let disposed = false;

    const applyTopics = (topics: Partial<LiveTopics>) => {
      const at = Date.now();
      setState((s) => {
        const next = { ...s.topics };
        for (const topic of TOPICS) {
          if (topic in topics) (next as Record<string, unknown>)[topic] = { data: topics[topic], at };
        }
        return { ...s, topics: next };
      });
    };

    // Fallback: one snapshot request every few seconds while streaming is broken
    // (e.g. a proxy that buffers or cuts SSE). The stream keeps being retried meanwhile.
    const poll = async () => {
      try {
        const res = await fetch("/api/dashboard/snapshot", { cache: "no-store" });
        if (res.status === 401) return void verifySession();
        if (!res.ok) return;
        applyTopics((await res.json()).data as Partial<LiveTopics>);
      } catch {
        // still offline
      }
    };
    const startPolling = () => {
      if (pollTimer || disposed) return;
      setState((s) => ({ ...s, mode: "polling" }));
      void poll();
      pollTimer = setInterval(poll, POLL_INTERVAL_MS);
    };
    const stopPolling = () => {
      if (!pollTimer) return;
      clearInterval(pollTimer);
      pollTimer = undefined;
      setState((s) => ({ ...s, mode: "stream" }));
    };

    const connect = () => {
      source = new EventSource("/api/dashboard/stream");
      source.onopen = () => {
        backoffMs = 2000;
        failures = 0;
        stopPolling();
        setState((s) => ({ ...s, connected: true }));
      };
      source.onerror = async () => {
        setState((s) => ({ ...s, connected: false, interrupted: true }));
        failures += 1;
        // An expired or revoked session looks like a stream error: check before retrying,
        // so a dead session goes to the sign-in page instead of retrying forever
        if (!(await verifySession()) || disposed) {
          source?.close();
          return;
        }
        if (failures >= POLL_AFTER_FAILURES) startPolling();
        // EventSource retries network errors itself, but gives up for good on an HTTP
        // error (e.g. the BFF's 502 while the load balancer restarts): reconnect manually
        if (source?.readyState === EventSource.CLOSED) {
          source.close();
          retryTimer = setTimeout(connect, backoffMs);
          backoffMs = Math.min(backoffMs * 2, 10000);
        }
      };
      for (const topic of TOPICS) {
        source.addEventListener(topic, (e) => {
          const data = JSON.parse((e as MessageEvent<string>).data);
          setState((s) => ({ ...s, connected: true, topics: { ...s.topics, [topic]: { data, at: Date.now() } } }));
        });
      }
    };
    connect();

    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      clearInterval(pollTimer);
      source?.close();
    };
  }, []);

  return <LiveContext.Provider value={state}>{children}</LiveContext.Provider>;
}

export function useLiveConnection() {
  const { connected, interrupted, mode } = useContext(LiveContext);
  return { connected, interrupted, mode };
}

/**
 * Live value of one topic, with optional pause (freeze the view) and an explicit
 * `refresh` that fetches once over HTTP (used right after the user changes something,
 * so the result shows without waiting for the next push).
 */
export function useLiveTopic<K extends LiveTopic>(topic: K, fetcher?: () => Promise<LiveTopics[K]>) {
  const { topics, connected, interrupted, mode } = useContext(LiveContext);
  const live = topics[topic] as Entry<LiveTopics[K]> | undefined;
  const [local, setLocal] = useState<Entry<LiveTopics[K]> | null>(null);
  const [frozen, setFrozen] = useState<Entry<LiveTopics[K]> | null>(null);
  const [paused, setPausedState] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const newest = !live ? local : !local ? live : live.at >= local.at ? live : local;
  const current = paused ? frozen : newest;

  const setPaused = (value: boolean) => {
    setPausedState(value);
    setFrozen(value ? newest : null);
  };

  const refresh = useCallback(async () => {
    if (!fetcher) return;
    setRefreshing(true);
    try {
      const data = await fetcher();
      const entry = { data, at: Date.now() };
      setLocal(entry);
      setFrozen((f) => (f ? entry : f));
      setFetchError(null);
    } catch (err: unknown) {
      setFetchError(err instanceof Error ? err.message : "Request to the load balancer failed");
    } finally {
      setRefreshing(false);
    }
  }, [fetcher]);

  return {
    data: current?.data ?? null,
    lastUpdated: current ? new Date(current.at) : null,
    loading: !current && !interrupted,
    refreshing,
    error:
      fetchError ??
      (!connected && interrupted && mode !== "polling"
        ? "Live connection to the load balancer lost — reconnecting…"
        : null),
    connected,
    paused,
    setPaused,
    refresh,
  };
}
