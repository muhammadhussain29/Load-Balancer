import { afterEach, describe, expect, it } from "vitest";
import { simulation } from "../src/middleware/simulation.js";
import { api } from "./helpers.js";

afterEach(() => {
  simulation.failed = false;
  simulation.delay = 0;
  simulation.failureStatus = 500;
  simulation.failureRate = 0;
  simulation.down = false;
});

describe("system endpoints", () => {
  it("reports liveness in the format the load balancer expects", async () => {
    const res = await api().get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "healthy", server_id: "test-server" });
  });

  it("reports readiness with database status", async () => {
    const res = await api().get("/ready");
    expect(res.status).toBe(200);
    expect(res.body.checks.database).toBe("up");
  });

  it("echoes requests and identifies the replica", async () => {
    const res = await api().post("/api/test?status=201").set("x-request-id", "abc").send({ hello: "world" });
    expect(res.status).toBe(201);
    expect(res.headers["x-served-by"]).toBe("test-server");
    expect(res.headers["x-request-id"]).toBe("abc");
    expect(res.body.body).toEqual({ hello: "world" });
  });

  it("returns JSON 404 for unknown routes", async () => {
    const res = await api().get("/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("ROUTE_NOT_FOUND");
  });

  it("serves the OpenAPI document", async () => {
    const res = await api().get("/openapi.json");
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe("3.1.0");
    expect(Object.keys(res.body.paths)).toContain("/api/orders");
  });
});

describe("behaviour simulation", () => {
  it("fails every request (including /health) when failure is simulated", async () => {
    await api().post("/_simulation").send({ failed: true, failure_status: 503 });
    expect((await api().get("/health")).status).toBe(503);
    expect((await api().get("/api/test")).body.code).toBe("SIMULATED_FAILURE");

    await api().post("/_simulation").send({ failed: false });
    expect((await api().get("/health")).status).toBe(200);
  });

  it("delays application traffic but not health checks", async () => {
    await api().post("/_simulation").send({ delay: 150 });
    const started = Date.now();
    await api().get("/api/test");
    expect(Date.now() - started).toBeGreaterThanOrEqual(140);

    const healthStart = Date.now();
    await api().get("/health");
    expect(Date.now() - healthStart).toBeLessThan(140);
  });

  it("fails a share of application requests at the configured failure rate, never health checks", async () => {
    await api().post("/_simulation").send({ failure_rate: 50 });
    const statuses: number[] = [];
    for (let i = 0; i < 60; i++) statuses.push((await api().get("/api/test")).status);
    const failures = statuses.filter((s) => s === 500).length;
    expect(failures).toBeGreaterThan(5);
    expect(failures).toBeLessThan(55);
    for (let i = 0; i < 10; i++) expect((await api().get("/health")).status).toBe(200);
    expect((await api().get("/_simulation")).body.simulation.state).toBe("flaky");
  });

  it("resets connections in down mode, and reset restores normal behaviour", async () => {
    await api().post("/_simulation").send({ down: true });
    await expect(api().get("/health")).rejects.toThrow();
    await api().post("/_simulation").send({ reset: true });
    expect((await api().get("/health")).status).toBe(200);
    expect((await api().get("/_simulation")).body.simulation.state).toBe("normal");
  });
});
