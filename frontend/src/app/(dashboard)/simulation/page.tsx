"use client";

import React, { useEffect, useState } from "react";
import { FlaskConical, RotateCcw, ShieldOff, Timer, Zap, Unplug, AlertOctagon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { EmptyState, ErrorNotice, PageHeader, inputClass } from "@/components/shared/PageHeader";
import { useServersData } from "@/hooks/useServersData";
import { useSession } from "@/lib/auth/SessionProvider";
import { serversService } from "@/lib/api/serversService";
import { systemService } from "@/lib/api/systemService";
import { getErrorMessage } from "@/lib/errors";
import type { BackendServer, ServerSimulationConfig, SimulationState } from "@/types/server";
import { simulationDraftError, type SimulationDraft } from "@/lib/validation";

const STATE_BADGE: Record<SimulationState, BadgeVariant> = {
  normal: "success",
  slow: "warning",
  flaky: "warning",
  failed: "danger",
  down: "danger",
};

function ServerChaosCard({
  server,
  canEdit,
  apply,
}: {
  server: BackendServer;
  canEdit: boolean;
  apply: (server: BackendServer, config: ServerSimulationConfig, label: string) => Promise<void>;
}) {
  const sim = server.simulation;
  const [draft, setDraft] = useState<SimulationDraft>({
    delay: sim?.delay ?? 0,
    failureRate: sim?.failure_rate ?? 0,
    failureStatus: sim?.failure_status ?? 500,
  });
  const [busy, setBusy] = useState(false);
  const [confirmDown, setConfirmDown] = useState(false);
  const draftError = simulationDraftError(draft);
  const state: SimulationState = sim?.state ?? "normal";

  const run = async (config: ServerSimulationConfig, label: string) => {
    setBusy(true);
    try {
      await apply(server, config, label);
    } finally {
      setBusy(false);
    }
  };

  const num = (value: string) => (value === "" ? NaN : Number(value));

  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <div className="flex items-start justify-between">
          <div>
            <p className="font-mono text-sm font-semibold text-zinc-900 dark:text-zinc-100">{server.server_id}</p>
            <p className="font-mono text-xs text-zinc-500">
              {server.host}:{server.port} · {server.healthy ? "healthy" : "unhealthy"}
            </p>
          </div>
          <Badge variant={STATE_BADGE[state]}>{state}</Badge>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <label className="space-y-1 text-[11px] text-zinc-500">
            <span className="flex items-center gap-1">
              <Timer className="h-3 w-3" /> Latency (ms)
            </span>
            <input type="number" min={0} max={30000} step={50} value={Number.isNaN(draft.delay) ? "" : draft.delay} disabled={!canEdit || busy} onChange={(e) => setDraft({ ...draft, delay: num(e.target.value) })} className={`${inputClass} w-full font-mono`} />
          </label>
          <label className="space-y-1 text-[11px] text-zinc-500">
            <span className="flex items-center gap-1">
              <Zap className="h-3 w-3" /> Failure rate (%)
            </span>
            <input type="number" min={0} max={100} step={5} value={Number.isNaN(draft.failureRate) ? "" : draft.failureRate} disabled={!canEdit || busy} onChange={(e) => setDraft({ ...draft, failureRate: num(e.target.value) })} className={`${inputClass} w-full font-mono`} />
          </label>
          <label className="space-y-1 text-[11px] text-zinc-500">
            <span className="flex items-center gap-1">
              <AlertOctagon className="h-3 w-3" /> Error status
            </span>
            <input type="number" min={400} max={599} value={Number.isNaN(draft.failureStatus) ? "" : draft.failureStatus} disabled={!canEdit || busy} onChange={(e) => setDraft({ ...draft, failureStatus: num(e.target.value) })} className={`${inputClass} w-full font-mono`} />
          </label>
        </div>
        {draftError && <p className="text-[11px] text-rose-600">{draftError}</p>}

        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={!canEdit || busy || Boolean(draftError)} onClick={() => void run({ delay: draft.delay, failure_rate: draft.failureRate, failure_status: draft.failureStatus }, "Latency and failure rate applied")}>
            Apply
          </Button>
          <Button size="sm" variant="outline" disabled={!canEdit || busy || state === "failed"} onClick={() => void run({ failed: true, failure_status: draft.failureStatus }, "Server now fails every request")}>
            Fail all
          </Button>
          <Button size="sm" variant="danger" disabled={!canEdit || busy || state === "down"} onClick={() => setConfirmDown(true)}>
            <Unplug className="h-3.5 w-3.5" /> Take down
          </Button>
          <Button size="sm" variant="ghost" disabled={!canEdit || busy || state === "normal"} onClick={() => void run({ state: "normal" }, "Server recovered")}>
            <RotateCcw className="h-3.5 w-3.5" /> Recover
          </Button>
        </div>
      </CardContent>
      <ConfirmModal
        isOpen={confirmDown}
        title={`Take ${server.server_id} down?`}
        message="Every connection to this backend, health checks included, will be reset until you recover it. Traffic fails over to the remaining servers."
        confirmText="Take down"
        isLoading={busy}
        onCancel={() => setConfirmDown(false)}
        onConfirm={() => {
          setConfirmDown(false);
          void run({ down: true }, "Server is down (connections reset)");
        }}
      />
    </Card>
  );
}

export default function SimulationPage() {
  const { servers, loading, error, refresh } = useServersData();
  const { canEdit } = useSession();
  const { toast } = useToast();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    systemService.getSystem().then(
      (s) => setEnabled(s.security.simulation_enabled),
      () => setEnabled(null)
    );
  }, []);

  const apply = async (server: BackendServer, config: ServerSimulationConfig, label: string) => {
    try {
      const result = (await serversService.setSimulation(server.server_id, config)) as { backend_synced?: boolean; backend_error?: string } | undefined;
      if (result && result.backend_synced === false) {
        toast({ type: "error", title: `${server.server_id}: backend did not accept the change`, message: result.backend_error });
      } else {
        toast({ type: "success", title: `${server.server_id}: ${label}` });
      }
      await refresh();
    } catch (err) {
      toast({ type: "error", title: "Simulation change failed", message: getErrorMessage(err, "Request failed") });
    }
  };

  const active = servers.filter((s) => (s.simulation?.state ?? "normal") !== "normal");

  const resetAll = async () => {
    setResetting(true);
    try {
      await Promise.all(active.map((s) => serversService.setSimulation(s.server_id, { state: "normal" })));
      toast({ type: "success", title: "All backends recovered" });
      await refresh();
    } catch (err) {
      toast({ type: "error", title: "Reset failed", message: getErrorMessage(err, "Request failed") });
    } finally {
      setResetting(false);
      setConfirmReset(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<FlaskConical className="h-6 w-6 text-indigo-500" />}
        title="Failure Simulation"
        description="Inject latency, intermittent errors, hard failures or full outages into individual backends to watch health checks, retries, the circuit breaker and failover react. Development and testing feature: disabled in production unless SIMULATION_ENABLED=true."
        actions={
          <Button variant="outline" size="sm" disabled={!canEdit || active.length === 0 || resetting} onClick={() => setConfirmReset(true)}>
            <RotateCcw className="h-3.5 w-3.5" /> Recover all ({active.length})
          </Button>
        }
      />

      {enabled === false && (
        <div className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
          <ShieldOff className="h-4 w-4" />
          Failure simulation is disabled on this load balancer (SIMULATION_ENABLED=false). Changes are rejected.
        </div>
      )}

      <div className="grid gap-3 rounded-lg border border-zinc-200 bg-white p-4 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 md:grid-cols-4">
        <p><strong className="text-zinc-800 dark:text-zinc-200">Latency</strong>: every application request waits; health checks are not delayed.</p>
        <p><strong className="text-zinc-800 dark:text-zinc-200">Failure rate</strong>: that share of requests fails; health checks pass, so retries and the circuit breaker must cope.</p>
        <p><strong className="text-zinc-800 dark:text-zinc-200">Fail all</strong>: every request, health checks included, gets the error status: the server leaves rotation.</p>
        <p><strong className="text-zinc-800 dark:text-zinc-200">Take down</strong>: connections are reset with no response, like a crashed process.</p>
      </div>

      {error && <ErrorNotice message={error} />}
      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-56" />
          ))}
        </div>
      ) : servers.length === 0 ? (
        <EmptyState title="No backend servers registered" description="Add servers on the Servers page first." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {servers.map((s) => (
            <ServerChaosCard key={`${s.server_id}:${s.simulation?.state}:${s.simulation?.delay}:${s.simulation?.failure_rate}`} server={s} canEdit={canEdit && enabled !== false} apply={apply} />
          ))}
        </div>
      )}

      <ConfirmModal
        isOpen={confirmReset}
        title="Recover every backend?"
        message={`Clears latency, failure rate, forced failures and outages on ${active.length} server(s).`}
        confirmText="Recover all"
        variant="primary"
        isLoading={resetting}
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => void resetAll()}
      />
    </div>
  );
}
