import React from "react";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveStreamProvider, POLL_INTERVAL_MS, useLiveConnection, useLiveTopic } from "@/lib/live/LiveStreamProvider";
import { MockEventSource } from "./setup";

function Probe() {
  const { data, error, loading } = useLiveTopic("overview");
  const { connected, mode } = useLiveConnection();
  return (
    <div>
      <span data-testid="status">{(data as { load_balancer_status?: string } | null)?.load_balancer_status ?? "none"}</span>
      <span data-testid="connected">{String(connected)}</span>
      <span data-testid="mode">{mode}</span>
      <span data-testid="loading">{String(loading)}</span>
      <span data-testid="error">{error ?? ""}</span>
    </div>
  );
}

const flush = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});

describe("LiveStreamProvider", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let replace: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/auth/me") return new Response(JSON.stringify({ data: { role: "admin" } }), { status: 200 });
      if (url === "/api/dashboard/snapshot") {
        return new Response(JSON.stringify({ data: { overview: { load_balancer_status: "polled" } } }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, pathname: "/servers", search: "", replace });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.stubGlobal("EventSource", MockEventSource);
  });

  it("shows pushed topics and the connection state", async () => {
    render(
      <LiveStreamProvider>
        <Probe />
      </LiveStreamProvider>
    );
    expect(screen.getByTestId("loading").textContent).toBe("true");
    const es = MockEventSource.instances[0];
    expect(es.url).toBe("/api/dashboard/stream");
    act(() => {
      es.open();
      es.emit("overview", { load_balancer_status: "running" });
    });
    expect(screen.getByTestId("status").textContent).toBe("running");
    expect(screen.getByTestId("connected").textContent).toBe("true");
    expect(screen.getByTestId("loading").textContent).toBe("false");
  });

  it("reconnects with backoff after the stream closes and reports the outage", async () => {
    render(
      <LiveStreamProvider>
        <Probe />
      </LiveStreamProvider>
    );
    act(() => MockEventSource.instances[0].open());
    await act(async () => MockEventSource.instances[0].fail());
    await flush();
    expect(screen.getByTestId("connected").textContent).toBe("false");
    expect(screen.getByTestId("error").textContent).toMatch(/reconnecting/);
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/me", expect.anything());
    await act(async () => vi.advanceTimersByTime(2000));
    expect(MockEventSource.instances).toHaveLength(2);
  });

  it("sends an expired session to the sign-in page instead of retrying", async () => {
    fetchMock.mockImplementation(async () => new Response("{}", { status: 401 }));
    render(
      <LiveStreamProvider>
        <Probe />
      </LiveStreamProvider>
    );
    await act(async () => MockEventSource.instances[0].fail());
    await flush();
    expect(replace).toHaveBeenCalledWith("/login?next=%2Fservers");
    await act(async () => vi.advanceTimersByTime(30000));
    expect(MockEventSource.instances).toHaveLength(1);
  });

  it("falls back to polling snapshots after repeated stream failures, and stops when the stream returns", async () => {
    render(
      <LiveStreamProvider>
        <Probe />
      </LiveStreamProvider>
    );
    for (let i = 0; i < 3; i++) {
      const es = MockEventSource.instances[MockEventSource.instances.length - 1];
      await act(async () => es.fail());
      await flush();
      await act(async () => vi.advanceTimersByTime(10000));
    }
    await flush();
    expect(screen.getByTestId("mode").textContent).toBe("polling");
    expect(fetchMock).toHaveBeenCalledWith("/api/dashboard/snapshot", expect.anything());
    expect(screen.getByTestId("status").textContent).toBe("polled");
    expect(screen.getByTestId("error").textContent).toBe("");

    const calls = fetchMock.mock.calls.filter(([u]) => u === "/api/dashboard/snapshot").length;
    await act(async () => vi.advanceTimersByTime(POLL_INTERVAL_MS));
    await flush();
    expect(fetchMock.mock.calls.filter(([u]) => u === "/api/dashboard/snapshot").length).toBeGreaterThan(calls);

    act(() => MockEventSource.instances[MockEventSource.instances.length - 1].open());
    expect(screen.getByTestId("mode").textContent).toBe("stream");
  });
});
