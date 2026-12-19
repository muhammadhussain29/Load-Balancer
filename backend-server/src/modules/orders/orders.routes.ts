import { Router } from "express";
import type { Prisma } from "../../generated/prisma/client.js";
import { forbidden, notFound, pageMeta, sendOk } from "../../lib/http.js";
import { invalidate } from "../../lib/cache.js";
import { publishOrderEvent } from "../../realtime/orderEvents.js";
import { db } from "../../lib/prisma.js";
import { uuidParam } from "../../lib/zod.js";
import { isSelfOrAdmin, requireAuth } from "../../middleware/auth.js";
import { createOrderBody, listOrdersQuery, updateStatusBody } from "./orders.schemas.js";
import { toOrder } from "./orders.serializer.js";
import { changeStatus, placeOrder, withItems } from "./orders.service.js";

export const ordersRouter = Router();
ordersRouter.use(requireAuth);

ordersRouter.post("/", async (req, res) => {
  const { items } = createOrderBody.parse(req.body);
  const order = await placeOrder(req.user!.id, items);
  await invalidate("catalog"); // stock levels changed
  const dto = toOrder(order);
  publishOrderEvent({
    type: "order.created",
    orderId: dto.id,
    userId: dto.userId,
    status: dto.status,
    total: dto.total,
    itemCount: dto.itemCount,
  });
  sendOk(res, dto, undefined, 201);
});

ordersRouter.get("/", async (req, res) => {
  const { page, limit, status, userId } = listOrdersQuery.parse(req.query);
  const isAdmin = req.user!.role === "ADMIN";
  const where: Prisma.OrderWhereInput = {
    ...(status ? { status } : {}),
    // Customers only ever see their own orders
    ...(isAdmin ? (userId ? { userId } : {}) : { userId: req.user!.id }),
  };
  const [total, orders] = await Promise.all([
    db().order.count({ where }),
    db().order.findMany({
      where,
      include: withItems,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  sendOk(res, orders.map(toOrder), pageMeta(page, limit, total));
});

ordersRouter.get("/:id", async (req, res) => {
  const { id } = uuidParam.parse(req.params);
  const order = await db().order.findUnique({ where: { id }, include: withItems });
  if (!order) throw notFound("Order");
  if (!isSelfOrAdmin(req, order.userId)) throw forbidden();
  sendOk(res, toOrder(order));
});

ordersRouter.patch("/:id/status", async (req, res) => {
  const { id } = uuidParam.parse(req.params);
  const { status } = updateStatusBody.parse(req.body);
  const { order, previousStatus } = await changeStatus(id, status, req.user!);
  if (status === "CANCELLED") await invalidate("catalog"); // stock returned
  const dto = toOrder(order);
  publishOrderEvent({
    type: "order.status_changed",
    orderId: dto.id,
    userId: dto.userId,
    status: dto.status,
    previousStatus,
    total: dto.total,
    itemCount: dto.itemCount,
  });
  sendOk(res, dto);
});
