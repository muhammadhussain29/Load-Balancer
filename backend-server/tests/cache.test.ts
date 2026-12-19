import { beforeAll, describe, expect, it } from "vitest";
import { api, createCatalogue, createUser, resetDatabase } from "./helpers.js";

let catalogue: Awaited<ReturnType<typeof createCatalogue>>;
let admin: Awaited<ReturnType<typeof createUser>>;
let customer: Awaited<ReturnType<typeof createUser>>;

beforeAll(async () => {
  await resetDatabase();
  catalogue = await createCatalogue();
  admin = await createUser("ADMIN");
  customer = await createUser();
});

describe("Redis response cache", () => {
  it("serves MISS then HIT with an identical body", async () => {
    const first = await api().get("/api/products?sort=name&limit=5");
    const second = await api().get("/api/products?limit=5&sort=name"); // same query, different order
    expect(first.headers["x-cache"]).toBe("MISS");
    expect(second.headers["x-cache"]).toBe("HIT");
    expect(second.body).toEqual(first.body);
    expect(second.headers["x-api-version"]).toBe("1");
  });

  it("caches v1 and v2 representations separately", async () => {
    await api().get("/api/products?limit=3");
    const v2 = await api().get("/api/products?limit=3").set("x-version", "v2");
    expect(v2.headers["x-cache"]).toBe("MISS");
    expect(v2.headers["x-api-version"]).toBe("2");
    expect(v2.body.data[0].title).toBeDefined();
    const v2Again = await api().get("/api/products?limit=3").set("x-version", "v2");
    expect(v2Again.headers["x-cache"]).toBe("HIT");
    expect(v2Again.headers["x-api-version"]).toBe("2");
  });

  it("invalidates the catalogue when a product changes", async () => {
    const id = catalogue.products.book.id;
    await api().get(`/api/products/${id}`);
    expect((await api().get(`/api/products/${id}`)).headers["x-cache"]).toBe("HIT");

    await api().patch(`/api/products/${id}`).set(admin.auth).send({ price: 99 });
    const after = await api().get(`/api/products/${id}`);
    expect(after.headers["x-cache"]).toBe("MISS");
    expect(after.body.data.price).toBe(99);
  });

  it("invalidates when an order changes stock", async () => {
    const id = catalogue.products.cheap.id;
    await api().get(`/api/products/${id}`);
    await api().post("/api/orders").set(customer.auth).send({ items: [{ productId: id, quantity: 4 }] });
    const after = await api().get(`/api/products/${id}`);
    expect(after.headers["x-cache"]).toBe("MISS");
    expect(after.body.data.stock).toBe(96);
  });

  it("never caches error responses", async () => {
    await api().get("/api/products/does-not-exist");
    const again = await api().get("/api/products/does-not-exist");
    expect(again.status).toBe(404);
    expect(again.headers["x-cache"]).toBe("MISS");
  });

  it("does not cache authenticated, non-catalogue endpoints", async () => {
    const res = await api().get("/api/orders").set(customer.auth);
    expect(res.headers["x-cache"]).toBeUndefined();
  });

  it("reports cache status in readiness and system info", async () => {
    expect((await api().get("/ready")).body.checks.cache).toBe("up");
    const info = await api().get("/api/system/info");
    expect(info.body.data.cache.hits).toBeGreaterThan(0);
  });
});
