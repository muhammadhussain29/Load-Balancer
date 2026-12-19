import bcrypt from "bcryptjs";
import request from "supertest";
import { createApp } from "../src/app.js";
import { flushCache, waitForCache } from "../src/lib/cache.js";
import { db } from "../src/lib/prisma.js";

export const app = createApp();
export const api = () => request(app);

export async function resetDatabase() {
  // Cached catalogue responses must not survive a data reset
  await waitForCache();
  await flushCache();
  await db().$executeRawUnsafe(
    'TRUNCATE TABLE "webhook_events", "reviews", "order_items", "orders", "refresh_tokens", "products", "categories", "users" CASCADE',
  );
}

let counter = 0;

/** Creates a user directly and returns a valid access token for it. */
export async function createUser(role: "CUSTOMER" | "ADMIN" = "CUSTOMER") {
  counter++;
  const email = `${role.toLowerCase()}${counter}@test.dev`;
  const user = await db().user.create({
    data: { email, name: `Test ${role} ${counter}`, role, passwordHash: await bcrypt.hash("Password123!", 4) },
  });
  const res = await api().post("/api/auth/login").send({ email, password: "Password123!" });
  return { user, token: res.body.data.accessToken as string, auth: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}

export async function createCatalogue() {
  const category = await db().category.create({ data: { name: "Gadgets", slug: "gadgets" } });
  const other = await db().category.create({ data: { name: "Books", slug: "books" } });
  const mk = (sku: string, name: string, priceCents: number, stock: number, categoryId = category.id) =>
    db().product.create({
      data: { sku, name, slug: sku.toLowerCase(), description: `${name} description`, priceCents, stock, categoryId },
    });
  const products = {
    cheap: await mk("GAD-1", "Cheap Cable", 999, 100),
    mid: await mk("GAD-2", "Wireless Mouse", 2999, 3),
    pricey: await mk("GAD-3", "Pro Headphones", 19999, 0),
    book: await mk("BOO-1", "Systems Design Book", 4500, 10, other.id),
  };
  return { category, other, products };
}
