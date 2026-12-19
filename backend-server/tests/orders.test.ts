import { beforeEach, describe, expect, it } from "vitest";
import { db } from "../src/lib/prisma.js";
import { api, createCatalogue, createUser, resetDatabase } from "./helpers.js";

let catalogue: Awaited<ReturnType<typeof createCatalogue>>;
let admin: Awaited<ReturnType<typeof createUser>>;
let alice: Awaited<ReturnType<typeof createUser>>;
let bob: Awaited<ReturnType<typeof createUser>>;

const stockOf = async (id: string) => (await db().product.findUniqueOrThrow({ where: { id } })).stock;

beforeEach(async () => {
  await resetDatabase();
  catalogue = await createCatalogue();
  admin = await createUser("ADMIN");
  alice = await createUser();
  bob = await createUser();
});

describe("placing orders", () => {
  it("reserves stock and snapshots prices", async () => {
    const { cheap, book } = catalogue.products;
    const res = await api()
      .post("/api/orders")
      .set(alice.auth)
      .send({ items: [{ productId: cheap.id, quantity: 2 }, { productId: book.id, quantity: 1 }, { productId: cheap.id, quantity: 1 }] });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: "PENDING", totalCents: 999 * 3 + 4500, itemCount: 4 });
    expect(res.body.data.items).toHaveLength(2); // duplicate lines merged
    expect(await stockOf(cheap.id)).toBe(97);
    expect(await stockOf(book.id)).toBe(9);
  });

  it("is all-or-nothing when any line lacks stock", async () => {
    const { cheap, mid } = catalogue.products;
    const res = await api()
      .post("/api/orders")
      .set(alice.auth)
      .send({ items: [{ productId: cheap.id, quantity: 1 }, { productId: mid.id, quantity: 4 }] });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: "INSUFFICIENT_STOCK", details: { available: 3, requested: 4 } });
    expect(await stockOf(cheap.id)).toBe(100); // rolled back
  });

  it("never oversells under concurrent orders", async () => {
    const { mid } = catalogue.products; // stock 3
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        api().post("/api/orders").set(alice.auth).send({ items: [{ productId: mid.id, quantity: 1 }] }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    expect(await stockOf(mid.id)).toBe(0);
  });

  it("rejects unknown products and invalid input", async () => {
    const unknown = await api()
      .post("/api/orders")
      .set(alice.auth)
      .send({ items: [{ productId: "00000000-0000-4000-8000-000000000000", quantity: 1 }] });
    expect(unknown.status).toBe(400);
    expect((await api().post("/api/orders").set(alice.auth).send({ items: [] })).status).toBe(400);
  });
});

describe("order visibility and lifecycle", () => {
  async function placeFor(user: typeof alice) {
    const res = await api()
      .post("/api/orders")
      .set(user.auth)
      .send({ items: [{ productId: catalogue.products.cheap.id, quantity: 5 }] });
    return res.body.data.id as string;
  }

  it("customers see only their own orders; admins see all", async () => {
    const aliceOrder = await placeFor(alice);
    await placeFor(bob);

    const mine = await api().get("/api/orders").set(alice.auth);
    expect(mine.body.meta.total).toBe(1);
    expect((await api().get(`/api/orders/${aliceOrder}`).set(bob.auth)).status).toBe(403);

    const all = await api().get("/api/orders").set(admin.auth);
    expect(all.body.meta.total).toBe(2);
    const filtered = await api().get(`/api/orders?userId=${bob.user.id}`).set(admin.auth);
    expect(filtered.body.meta.total).toBe(1);
  });

  it("enforces the status state machine", async () => {
    const id = await placeFor(alice);
    const move = (status: string, who = admin) => api().patch(`/api/orders/${id}/status`).set(who.auth).send({ status });

    expect((await move("SHIPPED")).status).toBe(409); // PENDING → SHIPPED not allowed
    expect((await move("PAID")).status).toBe(200);
    expect((await move("SHIPPED")).status).toBe(200);
    expect((await move("CANCELLED")).body.error.code).toBe("INVALID_TRANSITION");
    expect((await move("DELIVERED")).body.data.status).toBe("DELIVERED");
  });

  it("lets customers cancel only their own pending orders and restocks", async () => {
    const id = await placeFor(alice);
    expect(await stockOf(catalogue.products.cheap.id)).toBe(95);

    expect((await api().patch(`/api/orders/${id}/status`).set(bob.auth).send({ status: "CANCELLED" })).status).toBe(403);
    expect((await api().patch(`/api/orders/${id}/status`).set(alice.auth).send({ status: "PAID" })).status).toBe(403);

    const cancel = await api().patch(`/api/orders/${id}/status`).set(alice.auth).send({ status: "CANCELLED" });
    expect(cancel.body.data.status).toBe("CANCELLED");
    expect(await stockOf(catalogue.products.cheap.id)).toBe(100);
  });
});
