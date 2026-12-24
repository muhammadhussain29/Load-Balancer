import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("next=/routing") }));

import { LoginForm } from "@/app/login/LoginForm";
import { ServerForm } from "@/components/servers/ServerForm";

afterEach(() => vi.unstubAllGlobals());

describe("LoginForm", () => {
  it("requires both fields before calling the server", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<LoginForm />);
    await userEvent.click(screen.getByRole("button", { name: /sign in/i }));
    expect(screen.getByRole("alert").textContent).toMatch(/username and password/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the server's message for wrong credentials and the lockout time", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: "Invalid username or password" }), { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: "locked" }), { status: 429, headers: { "retry-after": "900" } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<LoginForm />);
    await userEvent.type(screen.getByLabelText("Username"), "admin");
    await userEvent.type(screen.getByLabelText("Password"), "wrong-password");
    await userEvent.click(screen.getByRole("button", { name: /sign in/i }));
    expect((await screen.findByRole("alert")).textContent).toBe("Invalid username or password");
    await userEvent.click(screen.getByRole("button", { name: /sign in/i }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Try again in 15 minute/));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ username: "admin", password: "wrong-password" });
  });

  it("continues to the requested page after signing in", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { user: {} } }), { status: 200 })));
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    render(<LoginForm />);
    await userEvent.type(screen.getByLabelText("Username"), "admin");
    await userEvent.type(screen.getByLabelText("Password"), "right-password-1");
    await userEvent.click(screen.getByRole("button", { name: /sign in/i }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/routing"));
  });
});

describe("ServerForm", () => {
  const setup = () => {
    const onSubmit = vi.fn();
    const { container } = render(<ServerForm onSubmit={onSubmit} onCancel={() => {}} />);
    const form = container.querySelector("form")!;
    return { onSubmit, form };
  };

  it("validates id, port and weight before submitting", async () => {
    const { onSubmit, form } = setup();
    fireEvent.submit(form);
    expect(screen.getByText("Server ID is required.")).toBeTruthy();

    await userEvent.type(screen.getByPlaceholderText("e.g. server-4"), "bad id!");
    fireEvent.submit(form);
    expect(screen.getByText(/can only contain letters/)).toBeTruthy();

    await userEvent.clear(screen.getByPlaceholderText("e.g. server-4"));
    await userEvent.type(screen.getByPlaceholderText("e.g. server-4"), "server-4");
    await userEvent.type(screen.getByPlaceholderText("8004"), "70000");
    fireEvent.submit(form);
    expect(screen.getByText(/Port must be a valid integer/)).toBeTruthy();

    await userEvent.clear(screen.getByPlaceholderText("8004"));
    await userEvent.type(screen.getByPlaceholderText("8004"), "8004");
    const weight = screen.getByDisplayValue("1");
    await userEvent.clear(weight);
    await userEvent.type(weight, "500");
    fireEvent.submit(form);
    expect(screen.getByText(/Weight must be an integer between 1 and 100/)).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    await userEvent.clear(weight);
    await userEvent.type(weight, "3");
    fireEvent.submit(form);
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ server_id: "server-4", host: "localhost", port: 8004, weight: 3 }));
  });
});
