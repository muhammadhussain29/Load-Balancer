/**
 * Seeds the database with a realistic, deterministic catalogue:
 * 6 categories, 72 products, 1 admin + 24 customers, ~90 orders and ~150 reviews.
 *
 *   node dist/db/seed.js          # seed only if the database is empty
 *   node dist/db/seed.js --reset  # wipe all data and reseed
 *
 * Account passwords come from SEED_ADMIN_PASSWORD and SEED_CUSTOMER_PASSWORD. When one is
 * unset, a random password is generated and printed once.
 */
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { OrderStatus } from "../generated/prisma/enums.js";
import { db, disconnectDatabase } from "../lib/prisma.js";

// Small deterministic PRNG (mulberry32) so every environment gets identical data
let seedState = 0x5eed;
function rand(): number {
  seedState |= 0;
  seedState = (seedState + 0x6d2b79f5) | 0;
  let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (min: number, max: number) => Math.floor(rand() * (max - min + 1)) + min;
const pick = <T>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];

const CATALOGUE = {
  electronics: {
    name: "Electronics",
    description: "Audio, wearables and accessories for everyday tech.",
    adjectives: ["Wireless", "Smart", "Portable", "Ultra-Slim", "Noise-Cancelling", "Pro", "Compact", "Fast-Charging"],
    nouns: ["Headphones", "Earbuds", "Smartwatch", "Power Bank", "Bluetooth Speaker", "USB-C Hub", "Webcam", "Mechanical Keyboard", "Gaming Mouse", "Monitor Arm"],
    price: [19, 349],
  },
  books: {
    name: "Books",
    description: "Engineering, design and business titles.",
    adjectives: ["Practical", "Modern", "Pragmatic", "Essential", "Advanced", "Hands-On"],
    nouns: ["Distributed Systems", "TypeScript", "System Design", "PostgreSQL", "Kubernetes", "Algorithms", "Product Design", "Site Reliability"],
    price: [15, 69],
  },
  "home-kitchen": {
    name: "Home & Kitchen",
    description: "Cookware, appliances and home essentials.",
    adjectives: ["Stainless", "Ceramic", "Non-Stick", "Programmable", "Cast-Iron", "Insulated"],
    nouns: ["Chef Knife", "Coffee Grinder", "French Press", "Dutch Oven", "Kettle", "Blender", "Cutting Board", "Water Bottle"],
    price: [12, 249],
  },
  "sports-outdoors": {
    name: "Sports & Outdoors",
    description: "Gear for training, hiking and the outdoors.",
    adjectives: ["Lightweight", "Waterproof", "Ergonomic", "Adjustable", "Trail", "All-Weather"],
    nouns: ["Yoga Mat", "Running Shoes", "Hiking Backpack", "Dumbbell Set", "Tent", "Headlamp", "Resistance Bands", "Cycling Gloves"],
    price: [9, 299],
  },
  clothing: {
    name: "Clothing",
    description: "Everyday apparel and outerwear.",
    adjectives: ["Organic", "Merino", "Classic", "Relaxed-Fit", "Recycled", "Performance"],
    nouns: ["T-Shirt", "Hoodie", "Rain Jacket", "Chinos", "Wool Socks", "Beanie", "Denim Jacket", "Polo Shirt"],
    price: [10, 189],
  },
  "toys-games": {
    name: "Toys & Games",
    description: "Board games, puzzles and building sets.",
    adjectives: ["Cooperative", "Strategy", "Family", "Classic", "Deluxe", "Travel"],
    nouns: ["Board Game", "Puzzle (1000 pcs)", "Building Set", "Card Game", "Chess Set", "Robot Kit"],
    price: [8, 129],
  },
} as const;

const FIRST = ["Ava", "Liam", "Noah", "Emma", "Zara", "Omar", "Mia", "Ethan", "Sara", "Ali", "Hana", "Lucas", "Aisha", "Leo", "Nora", "Yusuf", "Ivy", "Adam", "Lina", "Ryan", "Maya", "Sami", "Chloe", "Daniyal"];
const LAST = ["Khan", "Smith", "Garcia", "Chen", "Ahmed", "Patel", "Brown", "Kim", "Silva", "Malik", "Jones", "Rossi"];
const REVIEW_TEXT = [
  "Exactly as described, would buy again.",
  "Great value for the price.",
  "Solid build quality, fast delivery.",
  "Does the job, nothing special.",
  "Exceeded my expectations!",
  "Packaging could be better but the product is fine.",
  "Not quite what I expected.",
  "Five stars — highly recommended.",
];
const STATUSES: OrderStatus[] = ["PENDING", "PAID", "PAID", "SHIPPED", "DELIVERED", "DELIVERED", "DELIVERED", "CANCELLED"];

async function main() {
  const reset = process.argv.includes("--reset");
  const prisma = db();

  if (reset) {
    console.log("[seed] Resetting all data...");
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "reviews", "order_items", "orders", "refresh_tokens", "products", "categories", "users" CASCADE',
    );
  } else if ((await prisma.user.count()) > 0) {
    console.log("[seed] Database already contains data — skipping (use --reset to reseed).");
    return;
  }

  // Users
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || randomBytes(12).toString("base64url");
  const customerPassword = process.env.SEED_CUSTOMER_PASSWORD || randomBytes(12).toString("base64url");
  const [adminHash, customerHash] = await Promise.all([
    bcrypt.hash(adminPassword, 10),
    bcrypt.hash(customerPassword, 10),
  ]);
  await prisma.user.create({
    data: { email: "admin@nexus.dev", name: "Nexus Admin", passwordHash: adminHash, role: "ADMIN" },
  });
  const customers = [];
  for (let i = 0; i < FIRST.length; i++) {
    customers.push(
      await prisma.user.create({
        data: {
          email: `customer${i + 1}@nexus.dev`,
          name: `${FIRST[i]} ${pick(LAST)}`,
          passwordHash: customerHash,
          createdAt: new Date(Date.now() - int(5, 180) * 86_400_000),
        },
      }),
    );
  }

  // Categories & products
  const products = [];
  let skuCounter = 1;
  for (const [slug, def] of Object.entries(CATALOGUE)) {
    const category = await prisma.category.create({
      data: { name: def.name, slug, description: def.description },
    });
    const used = new Set<string>();
    while (used.size < 12) {
      const name = `${pick(def.adjectives)} ${pick(def.nouns)}`;
      if (used.has(name)) continue;
      used.add(name);
      const sku = `${slug.slice(0, 4).toUpperCase()}-${String(skuCounter++).padStart(4, "0")}`;
      const priceCents = int(def.price[0], def.price[1]) * 100 + pick([0, 49, 99, 99]);
      products.push(
        await prisma.product.create({
          data: {
            sku,
            name,
            slug: `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")}-${sku.toLowerCase()}`,
            description: `${name} from our ${def.name.toLowerCase()} range. ${def.description}`,
            priceCents,
            stock: rand() < 0.1 ? 0 : int(1, 250),
            categoryId: category.id,
            createdAt: new Date(Date.now() - int(1, 120) * 86_400_000),
          },
        }),
      );
    }
  }

  // Orders (snapshot prices; stock left as generated)
  let orderCount = 0;
  for (const customer of customers) {
    for (let n = int(1, 6); n > 0; n--) {
      const lines = new Map<string, { productId: string; quantity: number; unitPriceCents: number }>();
      for (let l = int(1, 4); l > 0; l--) {
        const p = pick(products);
        lines.set(p.id, { productId: p.id, quantity: int(1, 3), unitPriceCents: p.priceCents });
      }
      const items = [...lines.values()];
      await prisma.order.create({
        data: {
          userId: customer.id,
          status: pick(STATUSES),
          totalCents: items.reduce((s, i) => s + i.quantity * i.unitPriceCents, 0),
          createdAt: new Date(Date.now() - int(0, 90) * 86_400_000 - int(0, 86_399_999)),
          items: { create: items },
        },
      });
      orderCount++;
    }
  }

  // Reviews + rating aggregates
  let reviewCount = 0;
  for (const product of products) {
    const reviewers = new Set<string>();
    for (let r = int(0, 4); r > 0; r--) reviewers.add(pick(customers).id);
    for (const userId of reviewers) {
      await prisma.review.create({
        data: { productId: product.id, userId, rating: pick([3, 4, 4, 5, 5, 5, 2]), comment: pick(REVIEW_TEXT) },
      });
      reviewCount++;
    }
    const agg = await prisma.review.aggregate({
      where: { productId: product.id },
      _avg: { rating: true },
      _count: { _all: true },
    });
    await prisma.product.update({
      where: { id: product.id },
      data: { ratingAvg: agg._avg.rating ?? 0, ratingCount: agg._count._all },
    });
  }

  console.log(
    `[seed] Created 1 admin, ${customers.length} customers, ${Object.keys(CATALOGUE).length} categories, ` +
      `${products.length} products, ${orderCount} orders, ${reviewCount} reviews.`,
  );
  // Only generated passwords are printed; configured ones never reach the logs
  const shown = (configured: string | undefined, generated: string, name: string) =>
    configured ? `(from ${name})` : generated;
  console.log(
    `[seed] Login: admin@nexus.dev / ${shown(process.env.SEED_ADMIN_PASSWORD, adminPassword, "SEED_ADMIN_PASSWORD")}` +
      `  ·  customer1..${customers.length}@nexus.dev / ` +
      shown(process.env.SEED_CUSTOMER_PASSWORD, customerPassword, "SEED_CUSTOMER_PASSWORD"),
  );
}

main()
  .catch((err) => {
    console.error("[seed] Failed:", err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDatabase());
