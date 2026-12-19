import type { Category, Product } from "../../generated/prisma/client.js";
import { centsToAmount } from "../../lib/http.js";

type ProductWithCategory = Product & { category: Category };

const LOW_STOCK_THRESHOLD = 5;

/** v1 representation: flat fields, price as a decimal number. */
export function toProductV1(p: ProductWithCategory) {
  return {
    id: p.id,
    sku: p.sku,
    name: p.name,
    slug: p.slug,
    description: p.description,
    price: centsToAmount(p.priceCents),
    priceCents: p.priceCents,
    stock: p.stock,
    imageUrl: p.imageUrl,
    isActive: p.isActive,
    category: { id: p.category.id, name: p.category.name, slug: p.category.slug },
    rating: { average: Number(p.ratingAvg.toFixed(2)), count: p.ratingCount },
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

/**
 * v2 representation (served to `x-version: v2` clients, which the load balancer routes
 * to the "special" backend group): money object, availability enum, no raw stock count.
 */
export function toProductV2(p: ProductWithCategory) {
  return {
    id: p.id,
    sku: p.sku,
    title: p.name,
    slug: p.slug,
    summary: p.description.length > 140 ? `${p.description.slice(0, 137)}...` : p.description,
    price: {
      amount: (p.priceCents / 100).toFixed(2),
      currency: "USD",
      minorUnits: p.priceCents,
    },
    availability:
      p.stock === 0 ? "out_of_stock" : p.stock <= LOW_STOCK_THRESHOLD ? "low_stock" : "in_stock",
    category: p.category.slug,
    media: { primaryImage: p.imageUrl },
    rating: { stars: Number(p.ratingAvg.toFixed(1)), reviews: p.ratingCount },
    links: { self: `/api/products/${p.slug}` },
  };
}
