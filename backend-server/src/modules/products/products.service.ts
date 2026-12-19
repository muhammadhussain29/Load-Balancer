import type { Prisma } from "../../generated/prisma/client.js";
import { db } from "../../lib/prisma.js";

export interface ProductFilters {
  q?: string;
  category?: string;
  minPrice?: number;
  maxPrice?: number;
  inStock?: boolean;
}

/** Builds the shared WHERE clause for product listings (active products only). */
export function productWhere(f: ProductFilters): Prisma.ProductWhereInput {
  const price: Prisma.IntFilter = {};
  if (f.minPrice !== undefined) price.gte = Math.round(f.minPrice * 100);
  if (f.maxPrice !== undefined) price.lte = Math.round(f.maxPrice * 100);

  return {
    isActive: true,
    ...(f.category ? { category: { slug: f.category } } : {}),
    ...(Object.keys(price).length ? { priceCents: price } : {}),
    ...(f.inStock === true ? { stock: { gt: 0 } } : f.inStock === false ? { stock: 0 } : {}),
    ...(f.q
      ? {
          OR: [
            { name: { contains: f.q, mode: "insensitive" } },
            { description: { contains: f.q, mode: "insensitive" } },
            { sku: { contains: f.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
}

export const productOrderBy: Record<string, Prisma.ProductOrderByWithRelationInput[]> = {
  newest: [{ createdAt: "desc" }, { id: "asc" }],
  price_asc: [{ priceCents: "asc" }, { id: "asc" }],
  price_desc: [{ priceCents: "desc" }, { id: "asc" }],
  rating: [{ ratingAvg: "desc" }, { ratingCount: "desc" }, { id: "asc" }],
  name: [{ name: "asc" }, { id: "asc" }],
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function findProduct(idOrSlug: string) {
  return db().product.findFirst({
    where: UUID_RE.test(idOrSlug) ? { id: idOrSlug } : { slug: idOrSlug },
    include: { category: true },
  });
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_-]+/g, "-")
    .slice(0, 100);
}

/** Recomputes the denormalised rating aggregate for a product. */
export async function refreshRating(tx: Prisma.TransactionClient, productId: string) {
  const agg = await tx.review.aggregate({
    where: { productId },
    _avg: { rating: true },
    _count: { _all: true },
  });
  await tx.product.update({
    where: { id: productId },
    data: { ratingAvg: agg._avg.rating ?? 0, ratingCount: agg._count._all },
  });
}
