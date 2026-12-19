import { Router } from "express";
import type { Prisma } from "../../generated/prisma/client.js";
import { badRequest, forbidden, notFound, pageMeta, sendOk, unauthorized } from "../../lib/http.js";
import { db } from "../../lib/prisma.js";
import { paginationQuery, uuidParam } from "../../lib/zod.js";
import { isSelfOrAdmin, requireAuth, requireRole } from "../../middleware/auth.js";
import { hashPassword, verifyPassword } from "../auth/auth.service.js";
import { toOrder } from "../orders/orders.serializer.js";
import { listUsersQuery, updateMeBody, updateRoleBody } from "./users.schemas.js";
import { toPublicUser } from "./users.serializer.js";

export const usersRouter = Router();

// Every users endpoint requires authentication
usersRouter.use(requireAuth);

usersRouter.get("/me", async (req, res) => {
  const user = await db().user.findUnique({ where: { id: req.user!.id } });
  if (!user) throw notFound("User");
  sendOk(res, toPublicUser(user));
});

usersRouter.patch("/me", async (req, res) => {
  const body = updateMeBody.parse(req.body);
  const user = await db().user.findUnique({ where: { id: req.user!.id } });
  if (!user) throw notFound("User");

  const data: Prisma.UserUpdateInput = {};
  if (body.name) data.name = body.name;
  if (body.newPassword) {
    if (!(await verifyPassword(body.currentPassword!, user.passwordHash))) {
      throw unauthorized("Current password is incorrect");
    }
    data.passwordHash = await hashPassword(body.newPassword);
  }

  const updated = await db().user.update({ where: { id: user.id }, data });
  sendOk(res, toPublicUser(updated));
});

usersRouter.get("/", requireRole("ADMIN"), async (req, res) => {
  const { page, limit, q, role } = listUsersQuery.parse(req.query);
  const where: Prisma.UserWhereInput = {
    ...(role ? { role } : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { email: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const [total, users] = await Promise.all([
    db().user.count({ where }),
    db().user.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
  ]);
  sendOk(res, users.map(toPublicUser), pageMeta(page, limit, total));
});

usersRouter.get("/:id", async (req, res) => {
  const { id } = uuidParam.parse(req.params);
  if (!isSelfOrAdmin(req, id)) throw forbidden();
  const user = await db().user.findUnique({ where: { id } });
  if (!user) throw notFound("User");
  sendOk(res, toPublicUser(user));
});

usersRouter.patch("/:id/role", requireRole("ADMIN"), async (req, res) => {
  const { id } = uuidParam.parse(req.params);
  const { role } = updateRoleBody.parse(req.body);
  if (id === req.user!.id) throw badRequest("Admins cannot change their own role");
  const user = await db().user.update({ where: { id }, data: { role } });
  sendOk(res, toPublicUser(user));
});

usersRouter.delete("/:id", requireRole("ADMIN"), async (req, res) => {
  const { id } = uuidParam.parse(req.params);
  if (id === req.user!.id) throw badRequest("Admins cannot delete their own account");
  await db().user.delete({ where: { id } });
  res.status(204).end();
});

usersRouter.get("/:id/orders", async (req, res) => {
  const { id } = uuidParam.parse(req.params);
  if (!isSelfOrAdmin(req, id)) throw forbidden();
  const { page, limit } = paginationQuery.parse(req.query);
  const where = { userId: id };
  const [total, orders] = await Promise.all([
    db().order.count({ where }),
    db().order.findMany({
      where,
      include: { items: { include: { product: true } } },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  sendOk(res, orders.map(toOrder), pageMeta(page, limit, total));
});
