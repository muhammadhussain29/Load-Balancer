import { Router } from "express";
import { notFound, sendOk } from "../../lib/http.js";
import { db } from "../../lib/prisma.js";
import { requireAuth } from "../../middleware/auth.js";
import { toPublicUser } from "../users/users.serializer.js";
import { loginBody, refreshBody, registerBody } from "./auth.schemas.js";
import * as auth from "./auth.service.js";

export const authRouter = Router();

authRouter.post("/register", async (req, res) => {
  const body = registerBody.parse(req.body);
  sendOk(res, await auth.register(body), undefined, 201);
});

authRouter.post("/login", async (req, res) => {
  const { email, password } = loginBody.parse(req.body);
  sendOk(res, await auth.login(email, password));
});

authRouter.post("/refresh", async (req, res) => {
  const { refreshToken } = refreshBody.parse(req.body);
  sendOk(res, await auth.refresh(refreshToken));
});

authRouter.post("/logout", async (req, res) => {
  const { refreshToken } = refreshBody.parse(req.body);
  await auth.logout(refreshToken);
  res.status(204).end();
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const user = await db().user.findUnique({ where: { id: req.user!.id } });
  if (!user) throw notFound("User");
  sendOk(res, toPublicUser(user));
});
