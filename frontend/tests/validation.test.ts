import { describe, expect, it } from "vitest";
import { newUserError, passwordError, simulationDraftError } from "@/lib/validation";
import { safeNext } from "@/app/login/LoginForm";

describe("simulation form validation", () => {
  it("accepts valid values and rejects out-of-range ones", () => {
    expect(simulationDraftError({ delay: 250, failureRate: 30, failureStatus: 503 })).toBeNull();
    expect(simulationDraftError({ delay: -1, failureRate: 0, failureStatus: 500 })).toMatch(/Latency/);
    expect(simulationDraftError({ delay: 1.5, failureRate: 0, failureStatus: 500 })).toMatch(/Latency/);
    expect(simulationDraftError({ delay: 0, failureRate: 101, failureStatus: 500 })).toMatch(/Failure rate/);
    expect(simulationDraftError({ delay: 0, failureRate: NaN, failureStatus: 500 })).toMatch(/Failure rate/);
    expect(simulationDraftError({ delay: 0, failureRate: 0, failureStatus: 200 })).toMatch(/status/);
  });
});

describe("account validation", () => {
  it("mirrors the load balancer's username and password rules", () => {
    expect(newUserError("ops.viewer", "long-enough-1", "long-enough-1")).toBeNull();
    expect(newUserError("Ab", "long-enough-1", "long-enough-1")).toMatch(/Username/);
    expect(newUserError("has space", "long-enough-1", "long-enough-1")).toMatch(/Username/);
    expect(passwordError("short", "short")).toMatch(/at least 10/);
    expect(passwordError("long-enough-1", "different-1")).toMatch(/do not match/);
  });
});

describe("post-login redirect", () => {
  it("only follows same-site relative paths", () => {
    expect(safeNext("/servers?tab=1")).toBe("/servers?tab=1");
    expect(safeNext(null)).toBe("/dashboard");
    expect(safeNext("https://evil.example")).toBe("/dashboard");
    expect(safeNext("//evil.example")).toBe("/dashboard");
    expect(safeNext("/\\evil.example")).toBe("/dashboard");
    expect(safeNext("/login")).toBe("/dashboard");
  });
});
