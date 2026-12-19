import { beforeAll, describe, expect, it } from "vitest";
import { api, createCatalogue, createUser, resetDatabase } from "./helpers.js";

let catalogue: Awaited<ReturnType<typeof createCatalogue>>;
let admin: Awaited<ReturnType<typeof createUser>>;
let customer: Awaited<ReturnType<typeof createUser>>;

beforeAll(async () => {
  await resetDatabase();
  catalogue = await createCatalogue();
  admin = await createUser("ADMIN");
  customer = await createUser("CUSTOMER");
});

describe("catalogue (public)", () => {
  it("lists categories with active product counts", async () => {
    const res = await api().get("/api/categories");
    expect(res.status).toBe(200);
    expect(res.body.data.find((c: { slug: string }) => c.slug === "gadgets").productCount).toBe(3);
  });

  it("paginates products with metadata", async () => {
    const res = await api().get("/api/products?limit=2&page=2&sort=name");
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.meta).toMatchObject({ page: 2, limit: 2, total: 4, totalPages: 2, hasNext: false, hasPrev: true });
  });

  it("filters by category, price range, stock and search", async () => {
    const byCategory = await api().get("/api/products?category=books");
    expect(byCategory.body.data.map((p: { sku: string }) => p.sku)).toEqual(["BOO-1"]);

    const byPrice = await api().get("/api/products?minPrice=10&maxPrice=50&sort=price_asc");
    expect(byPrice.body.data.map((p: { sku: string }) => p.sku)).toEqual(["GAD-2", "BOO-1"]);

    const outOfStock = await api().get("/api/products?inStock=false");
    expect(outOfStock.body.data.map((p: { sku: string }) => p.sku)).toEqual(["GAD-3"]);

    const search = await api().get("/api/products?q=headphones");
    expect(search.body.data).toHaveLength(1);
  });

  it("gets a product by id or slug", async () => {
    const byId = await api().get(`/api/products/${catalogue.products.mid.id}`);
    const bySlug = await api().get("/api/products/gad-2");
    expect(byId.body.data.price).toBe(29.99);
    expect(bySlug.body.data.id).toBe(catalogue.products.mid.id);
    expect((await api().get("/api/products/missing-slug")).status).toBe(404);
  });

  it("serves the v2 representation via x-version header", async () => {
    const res = await api().get("/api/products?limit=10").set("x-version", "v2");
    expect(res.headers["x-api-version"]).toBe("2");
    const pricey = res.body.data.find((p: { sku: string }) => p.sku === "GAD-3");
    expect(pricey).toMatchObject({ title: "Pro Headphones", availability: "out_of_stock" });
    expect(pricey.price).toEqual({ amount: "199.99", currency: "USD", minorUnits: 19999 });
  });

  it("paginates v2 with cursors", async () => {
    const first = await api().get("/api/v2/products?limit=3");
    expect(first.body.data).toHaveLength(3);
    expect(first.body.meta.hasMore).toBe(true);
    const second = await api().get(`/api/v2/products?limit=3&cursor=${first.body.meta.nextCursor}`);
    expect(second.body.data).toHaveLength(1);
    expect(second.body.meta).toMatchObject({ hasMore: false, nextCursor: null });
    const ids = [...first.body.data, ...second.body.data].map((p: { id: string }) => p.id);
    expect(new Set(ids).size).toBe(4);
  });
});

describe("catalogue (admin)", () => {
  it("only admins can create products", async () => {
    const body = { sku: "GAD-9", name: "USB Charger", description: "Fast", price: 24.5, stock: 7, categoryId: catalogue.category.id };
    expect((await api().post("/api/products").send(body)).status).toBe(401);
    expect((await api().post("/api/products").set(customer.auth).send(body)).status).toBe(403);
    const res = await api().post("/api/products").set(admin.auth).send(body);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ priceCents: 2450, slug: "usb-charger-gad-9" });
  });

  it("rejects duplicate SKUs with 409", async () => {
    const body = { sku: "GAD-9", name: "Dup", description: "x", price: 1, categoryId: catalogue.category.id };
    expect((await api().post("/api/products").set(admin.auth).send(body)).status).toBe(409);
  });

  it("updates and soft-deletes products", async () => {
    const id = catalogue.products.cheap.id;
    const updated = await api().patch(`/api/products/${id}`).set(admin.auth).send({ price: 12, stock: 5 });
    expect(updated.body.data).toMatchObject({ price: 12, stock: 5 });

    expect((await api().delete(`/api/products/${id}`).set(admin.auth)).status).toBe(204);
    expect((await api().get(`/api/products/${id}`)).status).toBe(404);
  });

  it("validates image uploads", async () => {
    const id = catalogue.products.mid.id;
    const bad = await api()
      .post(`/api/products/${id}/image`)
      .set(admin.auth)
      .attach("image", Buffer.from("hello"), { filename: "x.txt", contentType: "text/plain" });
    expect(bad.status).toBe(400);

    const ok = await api()
      .post(`/api/products/${id}/image`)
      .set(admin.auth)
      .attach("image", Buffer.from([0x89, 0x50, 0x4e, 0x47]), { filename: "x.png", contentType: "image/png" });
    expect(ok.status).toBe(200);
    expect(ok.body.data.imageUrl).toMatch(/^\/uploads\/products\/.+\.png$/);
  });
});

describe("reviews", () => {
  it("updates the rating aggregate and allows one review per user", async () => {
    const id = catalogue.products.book.id;
    expect((await api().post(`/api/products/${id}/reviews`).send({ rating: 5 })).status).toBe(401);
    expect((await api().post(`/api/products/${id}/reviews`).set(customer.auth).send({ rating: 4 })).status).toBe(201);
    expect((await api().post(`/api/products/${id}/reviews`).set(admin.auth).send({ rating: 2 })).status).toBe(201);
    expect((await api().post(`/api/products/${id}/reviews`).set(customer.auth).send({ rating: 1 })).status).toBe(409);

    const product = await api().get(`/api/products/${id}`);
    expect(product.body.data.rating).toEqual({ average: 3, count: 2 });
    const list = await api().get(`/api/products/${id}/reviews`);
    expect(list.body.meta.total).toBe(2);
  });
});
