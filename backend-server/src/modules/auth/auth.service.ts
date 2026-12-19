import bcrypt from "bcryptjs";
import { env } from "../../config/env.js";
import type { User } from "../../generated/prisma/client.js";
import { conflict, unauthorized } from "../../lib/http.js";
import { db } from "../../lib/prisma.js";
import { generateRefreshToken, hashToken, signAccessToken } from "../../lib/tokens.js";
import { toPublicUser } from "../users/users.serializer.js";

const BCRYPT_ROUNDS = 10;

export const hashPassword = (password: string) => bcrypt.hash(password, BCRYPT_ROUNDS);
export const verifyPassword = (password: string, hash: string) => bcrypt.compare(password, hash);

async function issueTokens(user: User) {
  const { token, hash } = generateRefreshToken();
  await db().refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hash,
      expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
    },
  });
  return {
    user: toPublicUser(user),
    accessToken: signAccessToken({ id: user.id, email: user.email, role: user.role }),
    refreshToken: token,
    tokenType: "Bearer" as const,
    expiresIn: env.JWT_ACCESS_TTL_SECONDS,
  };
}

export async function register(input: { email: string; name: string; password: string }) {
  const existing = await db().user.findUnique({ where: { email: input.email } });
  if (existing) throw conflict("An account with this email already exists");
  const user = await db().user.create({
    data: { email: input.email, name: input.name, passwordHash: await hashPassword(input.password) },
  });
  return issueTokens(user);
}

export async function login(email: string, password: string) {
  const user = await db().user.findUnique({ where: { email } });
  // Same error for unknown email and wrong password (no account enumeration)
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    throw unauthorized("Invalid email or password");
  }
  return issueTokens(user);
}

/** Rotates a refresh token: the presented token is revoked and a new pair is issued. */
export async function refresh(refreshToken: string) {
  const stored = await db().refreshToken.findUnique({
    where: { tokenHash: hashToken(refreshToken) },
    include: { user: true },
  });
  if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
    throw unauthorized("Refresh token is invalid or expired");
  }
  await db().refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } });
  return issueTokens(stored.user);
}

export async function logout(refreshToken: string) {
  await db().refreshToken.updateMany({
    where: { tokenHash: hashToken(refreshToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
