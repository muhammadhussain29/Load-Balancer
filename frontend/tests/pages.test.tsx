import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BackendServer } from "@/types/server";

const session = { user: { username: "admin", role: "admin", kind: "session", actor: "admin" }, canEdit: true, loading: false };
const servers: BackendServer[] = [
  {
    server_id: "server-1",
    host: "localhost",
    port: 8001,
    healthy: true,
    enabled: true,
    total_requests: 0,
    successful_requests: 0,
    failed_requests: 0,
    average_response_time: 0,
    simulation: { delay: 0, failed: false, failure_status: 500, failure_rate: 0, down: false, state: "normal" },
  },
];
const refresh = vi.fn();
const setSimulation = vi.fn();
const toast = vi.fn();
const createUser = vi.fn();

vi.mock("@/lib/auth/SessionProvider", () => ({ useSession: () => session }));
vi.mock("@/hooks/useServersData", () => ({ useServersData: () => ({ servers, loading: false, error: null, refresh }) }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/lib/api/serversService", () => ({ serversService: { setSimulation: (...a: unknown[]) => setSimulation(...a) } }));
vi.mock("@/lib/api/systemService", () => ({
  systemService: {
    getSystem: vi.fn(async () => ({
      security: {
        simulation_enabled: true,
        admin_api_key: "configured",
        session_secret: "configured",
        session_ttl_seconds: 28800,
        management_read_auth: true,
        login_lockout: { max_failures: 5, lockout_seconds: 900 },
        allowed_backend_hosts: ["localhost"],
        cors_allowed_origins: [],
        simulation_token: "configured",
      },
      listeners: { proxy_port: 9000, admin_port: 9100, admin_plane_separate: true },
    })),
  },
  userService: {
    list: vi.fn(async () => ({ users: [{ username: "admin", role: "admin", created_at: "2026-12-01T00:00:00Z", updated_at: "", last_login_at: null }], persistent: true })),
    create: (...a: unknown[]) => createUser(...a),
  },
}));

import SimulationPage from "@/app/(dashboard)/simulation/page";
import SecurityPage from "@/app/(dashboard)/security/page";

beforeEach(() => {
  session.canEdit = true;
  session.user.role = "admin";
  setSimulation.mockResolvedValue({ backend_synced: true });
  createUser.mockResolvedValue({});
});

describe("Failure simulation page", () => {
  it("applies latency and failure rate, and asks before taking a server down", async () => {
    render(<SimulationPage />);
    const card = screen.getByText("server-1").closest("div.rounded-xl") as HTMLElement;
    const [latency, rate] = within(card).getAllByRole("spinbutton");
    await userEvent.clear(latency);
    await userEvent.type(latency, "300");
    await userEvent.clear(rate);
    await userEvent.type(rate, "25");
    await userEvent.click(within(card).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(setSimulation).toHaveBeenCalledWith("server-1", { delay: 300, failure_rate: 25, failure_status: 500 }));

    await userEvent.click(within(card).getByRole("button", { name: /take down/i }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(setSimulation).toHaveBeenCalledTimes(1);
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Take down" }));
    await waitFor(() => expect(setSimulation).toHaveBeenLastCalledWith("server-1", { down: true }));
  });

  it("blocks invalid input", async () => {
    render(<SimulationPage />);
    const [, rate] = screen.getAllByRole("spinbutton");
    await userEvent.clear(rate);
    await userEvent.type(rate, "150");
    expect(screen.getByText(/Failure rate must be between/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("is read-only for viewers", () => {
    session.canEdit = false;
    render(<SimulationPage />);
    for (const name of ["Apply", "Fail all"]) {
      expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("reports when the backend did not accept the change", async () => {
    setSimulation.mockResolvedValue({ backend_synced: false, backend_error: "HTTP 403" });
    render(<SimulationPage />);
    await userEvent.click(screen.getByRole("button", { name: "Fail all" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ type: "error", message: "HTTP 403" })));
  });
});

describe("Security page", () => {
  it("validates new accounts and creates them", async () => {
    render(<SecurityPage />);
    const form = await screen.findByRole("form", { name: "Create user" });
    await userEvent.type(within(form).getByLabelText("New username"), "ops");
    await userEvent.type(within(form).getByLabelText("New user password"), "short");
    await userEvent.type(within(form).getByLabelText("Repeat new user password"), "short");
    await userEvent.click(within(form).getByRole("button", { name: /add user/i }));
    expect(within(form).getByText(/at least 10/)).toBeTruthy();
    expect(createUser).not.toHaveBeenCalled();

    await userEvent.clear(within(form).getByLabelText("New user password"));
    await userEvent.clear(within(form).getByLabelText("Repeat new user password"));
    await userEvent.type(within(form).getByLabelText("New user password"), "ops-password-1");
    await userEvent.type(within(form).getByLabelText("Repeat new user password"), "ops-password-1");
    await userEvent.click(within(form).getByRole("button", { name: /add user/i }));
    await waitFor(() => expect(createUser).toHaveBeenCalledWith("ops", "ops-password-1", "viewer"));
  });

  it("never shows secret values and hides account management from viewers", async () => {
    session.canEdit = false;
    session.user.role = "viewer";
    render(<SecurityPage />);
    expect(await screen.findByText("Admin API key (automation)")).toBeTruthy();
    expect(screen.getAllByText("configured").length).toBeGreaterThan(0);
    expect(screen.queryByRole("form", { name: "Create user" })).toBeNull();
    expect(screen.getByRole("form", { name: "Change password" })).toBeTruthy();
  });
});
