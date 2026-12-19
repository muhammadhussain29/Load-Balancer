import { paginationQuery, z } from "../../lib/zod.js";

export const productSort = z.enum(["newest", "price_asc", "price_desc", "rating", "name"]);

const filters = {
  q: z.string().trim().max(100).optional().openapi({ description: "Search name and description" }),
  category: z.string().trim().max(100).optional().openapi({ description: "Category slug" }),
  minPrice: z.coerce.number().min(0).optional().openapi({ description: "Minimum price (currency units)" }),
  maxPrice: z.coerce.number().min(0).optional().openapi({ description: "Maximum price (currency units)" }),
  inStock: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
};

export const listProductsQuery = paginationQuery.extend({
  ...filters,
  sort: productSort.default("newest"),
});

export const listProductsV2Query = z.object({
  ...filters,
  cursor: z.string().uuid().optional().openapi({ description: "Opaque cursor from the previous page" }),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const createProductBody = z
  .object({
    sku: z.string().trim().min(3).max(40).openapi({ example: "ELEC-0099" }),
    name: z.string().trim().min(2).max(120).openapi({ example: "Noise-Cancelling Headphones" }),
    description: z.string().trim().min(1).max(2000),
    price: z.number().positive().max(1_000_000).openapi({ example: 129.99 }),
    stock: z.number().int().min(0).max(1_000_000).default(0),
    categoryId: z.string().uuid(),
    isActive: z.boolean().default(true),
  })
  .openapi("CreateProductRequest");

export const updateProductBody = createProductBody.partial().openapi("UpdateProductRequest");

export const createReviewBody = z
  .object({
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().max(1000).optional(),
  })
  .openapi("CreateReviewRequest");

export const productIdOrSlug = z.object({ idOrSlug: z.string().min(1).max(160) });
