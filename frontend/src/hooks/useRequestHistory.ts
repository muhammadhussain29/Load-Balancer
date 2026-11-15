"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { requestsService } from "@/lib/api/requestsService";
import { PaginatedRequests, RequestFilters, RequestLogItem } from "@/types/request";

export function useRequestHistory() {
  const [page, setPage] = useState<number>(1);
  const [limit, setLimit] = useState<number>(20);
  const [method, setMethod] = useState<string>("ALL");
  const [status, setStatus] = useState<string>("ALL");
  const [serverId, setServerId] = useState<string>("ALL");
  const [search, setSearch] = useState<string>("");

  const [data, setData] = useState<PaginatedRequests | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
  const [selectedRequest, setSelectedRequest] = useState<RequestLogItem | null>(null);

  const isMountedRef = useRef<boolean>(true);

  const isFiltered =
    method !== "ALL" ||
    status !== "ALL" ||
    serverId !== "ALL" ||
    search.trim() !== "";

  const fetchRequests = useCallback(
    async () => {
      const filters: RequestFilters = {
        page,
        limit,
        method,
        status,
        serverId,
        search,
      };

      try {
        const result = await requestsService.getRequests(filters);
        if (isMountedRef.current) {
          setData(result);
          setError(null);
        }
      } catch (err: unknown) {
        if (isMountedRef.current) {
          const msg = err instanceof Error ? err.message : "Failed to load request history";
          setError(msg);
        }
      } finally {
        if (isMountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [page, limit, method, status, serverId, search]
  );

  // Initial load and filter change trigger
  useEffect(() => {
    isMountedRef.current = true;
    let isIgnored = false;

    async function initialLoad() {
      await fetchRequests();
    }

    initialLoad();

    return () => {
      isIgnored = true;
      isMountedRef.current = !isIgnored && false;
    };
  }, [fetchRequests]);

  // Optional auto-refresh interval (every 3 seconds)
  useEffect(() => {
    if (!autoRefresh) return;

    const interval = setInterval(() => {
      fetchRequests();
    }, 3000);

    return () => clearInterval(interval);
  }, [autoRefresh, fetchRequests]);

  // Filter modifiers that reset to page 1
  const handleSearchChange = (q: string) => {
    setSearch(q);
    setPage(1);
  };

  const handleMethodChange = (m: string) => {
    setMethod(m);
    setPage(1);
  };

  const handleStatusChange = (s: string) => {
    setStatus(s);
    setPage(1);
  };

  const handleServerIdChange = (id: string) => {
    setServerId(id);
    setPage(1);
  };

  const handleLimitChange = (l: number) => {
    setLimit(l);
    setPage(1);
  };

  const handleResetFilters = () => {
    setSearch("");
    setMethod("ALL");
    setStatus("ALL");
    setServerId("ALL");
    setPage(1);
  };

  return {
    requests: data?.requests || [],
    page,
    limit,
    totalPages: data?.total_pages || 1,
    total: data?.total || 0,
    hasNext: data?.has_next || false,
    hasPrev: data?.has_prev || false,
    loading,
    refreshing,
    error,
    autoRefresh,
    selectedRequest,
    isFiltered,
    search,
    method,
    status,
    serverId,
    // Actions
    setPage,
    setSearch: handleSearchChange,
    setMethod: handleMethodChange,
    setStatus: handleStatusChange,
    setServerId: handleServerIdChange,
    setLimit: handleLimitChange,
    resetFilters: handleResetFilters,
    setSelectedRequest,
    setAutoRefresh,
    refresh: () => {
      setRefreshing(true);
      fetchRequests();
    },
  };
}
