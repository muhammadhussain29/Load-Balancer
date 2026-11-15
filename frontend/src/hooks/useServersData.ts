"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { serversService } from "@/lib/api/serversService";
import { BackendServer, ServerFormData, ServerSimulationConfig } from "@/types/server";
import { useToast } from "@/components/ui/Toast";

export function useServersData(autoRefreshInterval: number = 3000) {
  const [servers, setServers] = useState<BackendServer[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const { toast } = useToast();
  const isMountedRef = useRef(true);

  const fetchServers = useCallback(async () => {
    try {
      const data = await serversService.getServers();
      if (isMountedRef.current) {
        setServers(data);
        setError(null);
        setLastUpdated(new Date());
      }
    } catch (err: unknown) {
      if (isMountedRef.current) {
        const msg =
          err instanceof Error
            ? err.message
            : "Failed to fetch server statuses from Load Balancer";
        setError(msg);
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  // Initial load
  useEffect(() => {
    isMountedRef.current = true;
    let isIgnored = false;

    async function initialLoad() {
      await fetchServers();
    }

    initialLoad();

    return () => {
      isIgnored = true;
      isMountedRef.current = !isIgnored && false;
    };
  }, [fetchServers]);

  // Periodic polling
  useEffect(() => {
    if (!autoRefresh) return;

    const interval = setInterval(() => {
      fetchServers();
    }, autoRefreshInterval);

    return () => clearInterval(interval);
  }, [autoRefresh, autoRefreshInterval, fetchServers]);

  // Manual refresh
  const handleManualRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchServers();
  }, [fetchServers]);

  // Enable server action
  const handleEnableServer = useCallback(
    async (serverId: string) => {
      try {
        await serversService.enableServer(serverId);
        toast({
          type: "success",
          title: `Server ${serverId} Enabled`,
          message: `Server is now eligible to receive traffic if healthy.`,
        });
        await fetchServers();
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : `Failed to enable server ${serverId}`;
        toast({
          type: "error",
          title: "Enable Server Failed",
          message: msg,
        });
      }
    },
    [fetchServers, toast]
  );

  // Disable server action
  const handleDisableServer = useCallback(
    async (serverId: string) => {
      try {
        await serversService.disableServer(serverId);
        toast({
          type: "info",
          title: `Server ${serverId} Disabled`,
          message: `Server has been excluded from the Round Robin rotation.`,
        });
        await fetchServers();
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : `Failed to disable server ${serverId}`;
        toast({
          type: "error",
          title: "Disable Server Failed",
          message: msg,
        });
      }
    },
    [fetchServers, toast]
  );

  // Create server action
  const handleCreateServer = useCallback(
    async (data: ServerFormData) => {
      try {
        await serversService.createServer(data);
        toast({
          type: "success",
          title: "Server Added Successfully",
          message: `Server ${data.server_id} (${data.host}:${data.port}) added to cluster.`,
        });
        await fetchServers();
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : `Failed to create server ${data.server_id}`;
        toast({
          type: "error",
          title: "Create Server Failed",
          message: msg,
        });
        throw err;
      }
    },
    [fetchServers, toast]
  );

  // Update server action
  const handleUpdateServer = useCallback(
    async (serverId: string, data: Partial<ServerFormData>) => {
      try {
        await serversService.updateServer(serverId, data);
        toast({
          type: "success",
          title: "Server Updated Successfully",
          message: `Configuration for server ${serverId} has been updated.`,
        });
        await fetchServers();
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : `Failed to update server ${serverId}`;
        toast({
          type: "error",
          title: "Update Server Failed",
          message: msg,
        });
        throw err;
      }
    },
    [fetchServers, toast]
  );

  // Delete server action (supports graceful draining first)
  const handleDeleteServer = useCallback(
    async (serverId: string, drainFirst: boolean = false) => {
      try {
        await serversService.deleteServer(serverId, drainFirst);
        toast({
          type: "info",
          title: drainFirst ? "Server Draining for Removal" : "Server Removed",
          message: drainFirst
            ? `Server ${serverId} marked for draining. It will be removed once in-flight requests finish.`
            : `Server ${serverId} has been permanently removed from the cluster pool.`,
        });
        await fetchServers();
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : `Failed to remove server ${serverId}`;
        toast({
          type: "error",
          title: "Remove Server Failed",
          message: msg,
        });
        throw err;
      }
    },
    [fetchServers, toast]
  );

  // Drain server action
  const handleDrainServer = useCallback(
    async (serverId: string) => {
      try {
        await serversService.drainServer(serverId);
        toast({
          type: "info",
          title: `Server ${serverId} Draining`,
          message: `Server is now draining. In-flight requests will complete but no new requests will be sent.`,
        });
        await fetchServers();
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : `Failed to drain server ${serverId}`;
        toast({
          type: "error",
          title: "Drain Server Failed",
          message: msg,
        });
      }
    },
    [fetchServers, toast]
  );

  // Undrain server action
  const handleUndrainServer = useCallback(
    async (serverId: string) => {
      try {
        await serversService.undrainServer(serverId);
        toast({
          type: "success",
          title: `Server ${serverId} Restored`,
          message: `Draining cancelled. Server restored to normal rotation.`,
        });
        await fetchServers();
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : `Failed to restore server ${serverId}`;
        toast({
          type: "error",
          title: "Undrain Failed",
          message: msg,
        });
      }
    },
    [fetchServers, toast]
  );

  // Reset circuit breaker action
  const handleResetCircuitBreaker = useCallback(
    async (serverId: string) => {
      try {
        await serversService.resetCircuitBreaker(serverId);
        toast({
          type: "success",
          title: `Circuit Breaker Reset`,
          message: `Server ${serverId} circuit breaker has been reset to CLOSED state.`,
        });
        await fetchServers();
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : `Failed to reset circuit breaker for ${serverId}`;
        toast({
          type: "error",
          title: "Circuit Reset Failed",
          message: msg,
        });
      }
    },
    [fetchServers, toast]
  );

  // Set behavior simulation action
  const handleSetSimulation = useCallback(
    async (serverId: string, config: ServerSimulationConfig) => {
      try {
        await serversService.setSimulation(serverId, config);
        const desc =
          config.failed
            ? `Server ${serverId} failure induced (500). Health check updated.`
            : config.delay && config.delay > 0
            ? `Artificial delay of ${config.delay}ms set for ${serverId}.`
            : `Server ${serverId} restored to normal state (0ms delay).`;

        toast({
          type: config.failed ? "info" : "success",
          title: "Simulation Configured",
          message: desc,
        });
        await fetchServers();
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : `Failed to update simulation on ${serverId}`;
        toast({
          type: "error",
          title: "Simulation Update Failed",
          message: msg,
        });
        throw err;
      }
    },
    [fetchServers, toast]
  );

  // Restore single server to normal
  const handleRestoreServer = useCallback(
    async (serverId: string) => {
      await handleSetSimulation(serverId, { delay: 0, failed: false });
    },
    [handleSetSimulation]
  );

  // Reset all servers to normal (delay: 0, failed: false)
  const handleResetAllSimulations = useCallback(async () => {
    try {
      await Promise.all(
        servers.map((s) =>
          serversService.setSimulation(s.server_id, { delay: 0, failed: false })
        )
      );
      toast({
        type: "info",
        title: "All Simulations Reset",
        message: "All backend servers restored to normal latency (0ms) and healthy status.",
      });
      await fetchServers();
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to reset simulations";
      toast({
        type: "error",
        title: "Simulation Reset Failed",
        message: msg,
      });
    }
  }, [servers, fetchServers, toast]);

  // Computed summary counts
  const totalServers = servers.length;
  const healthyCount = servers.filter((s) => s.healthy).length;
  const unhealthyCount = servers.filter((s) => !s.healthy).length;
  const enabledCount = servers.filter((s) => s.enabled).length;
  const disabledCount = servers.filter((s) => !s.enabled).length;
  const drainingCount = servers.filter((s) => s.draining).length;
  const trippedCircuitsCount = servers.filter(
    (s) => s.circuit_breaker?.state === "OPEN"
  ).length;
  const inRotationCount = servers.filter(
    (s) => s.healthy && s.enabled && !s.draining && s.circuit_breaker?.state !== "OPEN"
  ).length;

  return {
    servers,
    totalServers,
    healthyCount,
    unhealthyCount,
    enabledCount,
    disabledCount,
    drainingCount,
    trippedCircuitsCount,
    inRotationCount,
    loading,
    refreshing,
    error,
    lastUpdated,
    autoRefresh,
    setAutoRefresh,
    refresh: handleManualRefresh,
    enableServer: handleEnableServer,
    disableServer: handleDisableServer,
    drainServer: handleDrainServer,
    undrainServer: handleUndrainServer,
    resetCircuitBreaker: handleResetCircuitBreaker,
    createServer: handleCreateServer,
    updateServer: handleUpdateServer,
    deleteServer: handleDeleteServer,
    setSimulation: handleSetSimulation,
    restoreServer: handleRestoreServer,
    resetAllSimulations: handleResetAllSimulations,
  };
}
