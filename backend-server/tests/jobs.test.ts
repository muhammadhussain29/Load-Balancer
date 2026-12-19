import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeJobs, startJobWorker } from "../src/modules/jobs/queue.js";
import { api, createCatalogue, createUser, resetDatabase } from "./helpers.js";

let admin: Awaited<ReturnType<typeof createUser>>;
let customer: Awaited<ReturnType<typeof createUser>>;

beforeAll(async () => {
  await resetDatabase();
  const catalogue = await createCatalogue();
  admin = await createUser("ADMIN");
  customer = await createUser();
  await api().post("/api/orders").set(customer.auth).send({ items: [{ productId: catalogue.products.cheap.id, quantity: 3 }] });
  await api().post("/api/orders").set(customer.auth).send({ items: [{ productId: catalogue.products.book.id, quantity: 1 }] });
  startJobWorker();
});

afterAll(async () => {
  await closeJobs();
});

async function waitForJob(statusUrl: string, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  const seenStates = new Set<string>();
  while (Date.now() < deadline) {
    const res = await api().get(statusUrl).set(admin.auth);
    seenStates.add(res.body.data.state);
    if (["completed", "failed"].includes(res.body.data.state)) return { job: res.body.data, seenStates };
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("job did not finish");
}

describe("async sales report job", () => {
  it("returns 202 + Location and completes in the background", async () => {
    const res = await api().post("/api/reports/sales").set(admin.auth).send({ groupBy: "category" });
    expect(res.status).toBe(202);
    expect(res.headers.location).toBe(res.body.data.statusUrl);

    const { job, seenStates } = await waitForJob(res.body.data.statusUrl);
    expect(job.state).toBe("completed");
    expect(job.progress).toBe(100);
    expect(seenStates.has("active") || seenStates.has("waiting")).toBe(true);
    expect(job.result.totals).toEqual({ orders: 2, items: 4, revenue: 74.97 });
    expect(job.result.rows.map((r: { key: string }) => r.key)).toEqual(["Books", "Gadgets"]);
    expect(job.requestedVia).toBe("test-server");
    expect(job.processedBy).toBe("test-server");
  });

  it("supports grouping by day", async () => {
    const res = await api().post("/api/reports/sales").set(admin.auth).send({ groupBy: "day" });
    const { job } = await waitForJob(res.body.data.statusUrl);
    expect(job.result.rows[0].key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("is admin-only and validates input", async () => {
    expect((await api().post("/api/reports/sales").set(customer.auth).send({})).status).toBe(403);
    expect((await api().post("/api/reports/sales").set(admin.auth).send({ groupBy: "week" })).status).toBe(400);
    expect(
      (await api().post("/api/reports/sales").set(admin.auth).send({ from: "2026-12-10T00:00:00Z", to: "2026-01-01T00:00:00Z" })).status,
    ).toBe(400);
    expect((await api().get("/api/jobs/00000000-0000-4000-8000-000000000000").set(admin.auth)).status).toBe(404);
  });
});
