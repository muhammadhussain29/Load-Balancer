import { beforeAll, describe, expect, it } from "vitest";
import { api, createCatalogue, createUser, resetDatabase } from "./helpers.js";

let customer: Awaited<ReturnType<typeof createUser>>;
let other: Awaited<ReturnType<typeof createUser>>;
let admin: Awaited<ReturnType<typeof createUser>>;

beforeAll(async () => {
  await resetDatabase();
  const catalogue = await createCatalogue();
  customer = await createUser();
  other = await createUser();
  admin = await createUser("ADMIN");
  await api().post(`/api/products/${catalogue.products.book.id}/reviews`).set(customer.auth).send({ rating: 5, comment: "Great" });
  await api().post("/api/orders").set(customer.auth).send({ items: [{ productId: catalogue.products.cheap.id, quantity: 1 }] });
});

const gql = (query: string, variables?: object, auth?: object) =>
  api().post("/graphql").set(auth ?? {}).send({ query, variables });

describe("GraphQL /graphql", () => {
  it("queries the catalogue with nested categories and reviews", async () => {
    const res = await gql(`{
      products(category: "books", first: 5) {
        totalCount
        nodes { name price stock category { slug name } reviews { rating author } }
      }
    }`);
    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    const conn = res.body.data.products;
    expect(conn.totalCount).toBe(1);
    expect(conn.nodes[0]).toMatchObject({ name: "Systems Design Book", price: 45, category: { slug: "books" } });
    expect(conn.nodes[0].reviews[0].rating).toBe(5);
  });

  it("supports variables, sorting and lookups by slug", async () => {
    const res = await gql(
      `query($sort: ProductSort, $slug: String) {
        products(sort: $sort, first: 2) { nodes { name } }
        product(slug: $slug) { sku category { productCount } }
        categories { slug productCount }
      }`,
      { sort: "PRICE_DESC", slug: "gad-2" },
    );
    expect(res.body.data.products.nodes[0].name).toBe("Pro Headphones");
    expect(res.body.data.product).toEqual({ sku: "GAD-2", category: { productCount: 3 } });
    expect(res.body.data.categories).toHaveLength(2);
  });

  it("works over GET for queries", async () => {
    const res = await api().get("/graphql").query({ query: "{ categories { slug } }" });
    expect(res.status).toBe(200);
    expect(res.body.data.categories.map((c: { slug: string }) => c.slug)).toEqual(["books", "gadgets"]);
  });

  it("resolves `me` only with a token and enforces RBAC on `user`", async () => {
    expect((await gql("{ me { email } }")).body.data.me).toBeNull();
    const me = await gql("{ me { email orders { status itemCount } } }", undefined, customer.auth);
    expect(me.body.data.me).toEqual({ email: customer.user.email, orders: [{ status: "PENDING", itemCount: 1 }] });

    const forbidden = await gql(`{ user(id: "${other.user.id}") { email } }`, undefined, customer.auth);
    expect(forbidden.body.errors[0].extensions.code).toBe("FORBIDDEN");
    const anonymous = await gql(`{ user(id: "${other.user.id}") { email } }`);
    expect(anonymous.body.errors[0].extensions.code).toBe("UNAUTHENTICATED");
    const asAdmin = await gql(`{ user(id: "${other.user.id}") { email } }`, undefined, admin.auth);
    expect(asAdmin.body.data.user.email).toBe(other.user.email);
  });

  it("rejects invalid and overly deep queries", async () => {
    // GraphQL-over-HTTP: legacy application/json clients get 200 + errors,
    // application/graphql-response+json clients get 400 for validation failures
    const invalid = await gql("{ products { nope } }");
    expect(invalid.body.errors[0].message).toMatch(/nope/);
    const strict = await api()
      .post("/graphql")
      .set("Accept", "application/graphql-response+json")
      .send({ query: "{ products { nope } }" });
    expect(strict.status).toBe(400);

    const deep = await gql(
      "{ categories { products { category { products { category { products { category { name } } } } } } } }",
    );
    expect(deep.body.data).toBeUndefined();
    expect(deep.body.errors[0].message).toMatch(/depth 8 exceeds the maximum of 6/);
  });

  it("rejects queries that fan out too widely, even when shallow", async () => {
    // Depth 4, but 20 categories × 50 products × 50 reviews
    const wide = await gql("{ categories { products(first: 50) { reviews(first: 50) { rating } } } }");
    expect(wide.body.data).toBeUndefined();
    expect(wide.body.errors[0].extensions.code).toBe("QUERY_TOO_EXPENSIVE");

    // Aliases multiply work without adding depth
    const alias = (i: number) => `a${i}: products(first: 50) { nodes { name reviews(first: 10) { rating } } }`;
    const aliased = await gql(`{ ${Array.from({ length: 4 }, (_, i) => alias(i)).join(" ")} }`);
    expect(aliased.body.errors[0].extensions.code).toBe("QUERY_TOO_EXPENSIVE");

    // Ordinary queries stay well under the limit
    const normal = await gql("{ products(first: 20, sort: RATING) { nodes { name category { name } reviews { rating } } } }");
    expect(normal.body.errors).toBeUndefined();
  });
});
