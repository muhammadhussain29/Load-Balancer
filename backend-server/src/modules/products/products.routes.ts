import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { Router, type Request } from "express";
import multer from "multer";
import { env } from "../../config/env.js";
import { badRequest, conflict, notFound, pageMeta, sendOk } from "../../lib/http.js";
import { cacheResponse, invalidate } from "../../lib/cache.js";
import { db } from "../../lib/prisma.js";
import { paginationQuery, uuidParam } from "../../lib/zod.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import {
  createProductBody,
  createReviewBody,
  listProductsQuery,
  listProductsV2Query,
  productIdOrSlug,
  updateProductBody,
} from "./products.schemas.js";
import { toProductV1, toProductV2 } from "./products.serializer.js";
import { findProduct, productOrderBy, productWhere, refreshRating, slugify } from "./products.service.js";

export const productsRouter = Router();
export const productsV2Router = Router();

/** Clients opt into the v2 representation with `x-version: v2` (header-routed by the LB). */
const wantsV2 = (req: Request) => ["v2", "2"].includes(String(req.headers["x-version"] ?? "").toLowerCase());

// ---------------------------------------------------------------- v2 (cursor pagination)

async function listV2(req: Request) {
  const { cursor, limit, ...filters } = listProductsV2Query.parse(req.query);
  const rows = await db().product.findMany({
    where: productWhere(filters),
    include: { category: true },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return {
    items: items.map(toProductV2),
    page: { limit, nextCursor: hasMore ? items[items.length - 1].id : null, hasMore },
  };
}

productsV2Router.get("/", cacheResponse("catalog"), async (req, res) => {
  const { items, page } = await listV2(req);
  res.setHeader("x-api-version", "2");
  sendOk(res, items, page);
});

// ---------------------------------------------------------------- v1

productsRouter.get("/", cacheResponse("catalog"), async (req, res) => {
  if (wantsV2(req)) {
    const { items, page } = await listV2(req);
    res.setHeader("x-api-version", "2");
    return sendOk(res, items, page);
  }

  const { page, limit, sort, ...filters } = listProductsQuery.parse(req.query);
  const where = productWhere(filters);
  const [total, products] = await Promise.all([
    db().product.count({ where }),
    db().product.findMany({
      where,
      include: { category: true },
      orderBy: productOrderBy[sort],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  res.setHeader("x-api-version", "1");
  sendOk(res, products.map(toProductV1), pageMeta(page, limit, total));
});

productsRouter.get("/:idOrSlug", cacheResponse("catalog"), async (req, res) => {
  const { idOrSlug } = productIdOrSlug.parse(req.params);
  const product = await findProduct(idOrSlug);
  if (!product || !product.isActive) throw notFound("Product");
  res.setHeader("x-api-version", wantsV2(req) ? "2" : "1");
  sendOk(res, wantsV2(req) ? toProductV2(product) : toProductV1(product));
});

productsRouter.post("/", requireRole("ADMIN"), async (req, res) => {
  const body = createProductBody.parse(req.body);
  const category = await db().category.findUnique({ where: { id: body.categoryId } });
  if (!category) throw badRequest("categoryId does not reference an existing category");

  const product = await db().product.create({
    data: {
      sku: body.sku,
      name: body.name,
      slug: `${slugify(body.name)}-${body.sku.toLowerCase()}`,
      description: body.description,
      priceCents: Math.round(body.price * 100),
      stock: body.stock,
      isActive: body.isActive,
      categoryId: body.categoryId,
    },
    include: { category: true },
  });
  await invalidate("catalog");
  sendOk(res, toProductV1(product), undefined, 201);
});

productsRouter.patch("/:id", requireRole("ADMIN"), async (req, res) => {
  const { id } = uuidParam.parse(req.params);
  const body = updateProductBody.parse(req.body);
  const product = await db().product.update({
    where: { id },
    data: {
      ...(body.sku !== undefined ? { sku: body.sku } : {}),
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.price !== undefined ? { priceCents: Math.round(body.price * 100) } : {}),
      ...(body.stock !== undefined ? { stock: body.stock } : {}),
      ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
      ...(body.categoryId !== undefined ? { categoryId: body.categoryId } : {}),
    },
    include: { category: true },
  });
  await invalidate("catalog");
  sendOk(res, toProductV1(product));
});

/** Soft delete: the product disappears from the catalogue but order history stays intact. */
productsRouter.delete("/:id", requireRole("ADMIN"), async (req, res) => {
  const { id } = uuidParam.parse(req.params);
  await db().product.update({ where: { id }, data: { isActive: false } });
  await invalidate("catalog");
  res.status(204).end();
});

// ---------------------------------------------------------------- image upload

const uploadDir = path.resolve(env.UPLOAD_DIR, "products");
mkdirSync(uploadDir, { recursive: true });

const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, file, cb) => cb(null, `${randomUUID()}${IMAGE_TYPES[file.mimetype]}`),
  }),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (IMAGE_TYPES[file.mimetype]) cb(null, true);
    else cb(badRequest("Only JPEG, PNG, WebP or GIF images are allowed"));
  },
});

productsRouter.post("/:id/image", requireRole("ADMIN"), upload.single("image"), async (req, res) => {
  const { id } = uuidParam.parse(req.params);
  if (!req.file) throw badRequest("Multipart field 'image' is required");
  const product = await db().product.update({
    where: { id },
    data: { imageUrl: `/uploads/products/${req.file.filename}` },
    include: { category: true },
  });
  await invalidate("catalog");
  sendOk(res, toProductV1(product));
});

// ---------------------------------------------------------------- reviews

productsRouter.get("/:id/reviews", cacheResponse("catalog"), async (req, res) => {
  const { id } = uuidParam.parse(req.params);
  const { page, limit } = paginationQuery.parse(req.query);
  const [total, reviews] = await Promise.all([
    db().review.count({ where: { productId: id } }),
    db().review.findMany({
      where: { productId: id },
      include: { user: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  sendOk(
    res,
    reviews.map((r) => ({
      id: r.id,
      rating: r.rating,
      comment: r.comment,
      author: r.user.name,
      createdAt: r.createdAt.toISOString(),
    })),
    pageMeta(page, limit, total),
  );
});

productsRouter.post("/:id/reviews", requireAuth, async (req, res) => {
  const { id } = uuidParam.parse(req.params);
  const body = createReviewBody.parse(req.body);

  const review = await db().$transaction(async (tx) => {
    const product = await tx.product.findFirst({ where: { id, isActive: true } });
    if (!product) throw notFound("Product");
    const existing = await tx.review.findUnique({
      where: { productId_userId: { productId: id, userId: req.user!.id } },
    });
    if (existing) throw conflict("You have already reviewed this product");
    const created = await tx.review.create({
      data: { productId: id, userId: req.user!.id, rating: body.rating, comment: body.comment },
    });
    await refreshRating(tx, id);
    return created;
  });
  await invalidate("catalog");

  sendOk(
    res,
    { id: review.id, rating: review.rating, comment: review.comment, createdAt: review.createdAt.toISOString() },
    undefined,
    201,
  );
});
