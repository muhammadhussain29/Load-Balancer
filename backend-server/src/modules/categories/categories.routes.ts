import { Router } from "express";
import { notFound, sendOk } from "../../lib/http.js";
import { cacheResponse } from "../../lib/cache.js";
import { db } from "../../lib/prisma.js";
import { z } from "../../lib/zod.js";

export const categoriesRouter = Router();

const toCategory = (c: {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  _count: { products: number };
}) => ({
  id: c.id,
  name: c.name,
  slug: c.slug,
  description: c.description,
  productCount: c._count.products,
});

const countActive = { _count: { select: { products: { where: { isActive: true } } } } };

categoriesRouter.get("/", cacheResponse("catalog"), async (_req, res) => {
  const categories = await db().category.findMany({ include: countActive, orderBy: { name: "asc" } });
  sendOk(res, categories.map(toCategory));
});

categoriesRouter.get("/:slug", cacheResponse("catalog"), async (req, res) => {
  const { slug } = z.object({ slug: z.string().min(1).max(100) }).parse(req.params);
  const category = await db().category.findUnique({ where: { slug }, include: countActive });
  if (!category) throw notFound("Category");
  sendOk(res, toCategory(category));
});
