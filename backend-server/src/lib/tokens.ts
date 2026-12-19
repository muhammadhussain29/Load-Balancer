import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import type { AuthUser } from "../middleware/auth.js";

const ISSUER = "nexus-shop";

export function signAccessToken(user: AuthUser): string {
  return jwt.sign({ email: user.email, role: user.role }, env.JWT_SECRET, {
    subject: user.id,
    issuer: ISSUER,
    expiresIn: env.JWT_ACCESS_TTL_SECONDS,
    algorithm: "HS256",
  });
}

export function verifyAccessToken(token: string): AuthUser {
  const payload = jwt.verify(token, env.JWT_SECRET, {
    issuer: ISSUER,
    algorithms: ["HS256"],
  }) as jwt.JwtPayload;
  if (!payload.sub || typeof payload.email !== "string") throw new Error("Malformed token");
  return { id: payload.sub, email: payload.email, role: payload.role };
}

/** Opaque refresh token; only its SHA-256 hash is stored. */
export function generateRefreshToken(): { token: string; hash: string } {
  const token = crypto.randomBytes(48).toString("base64url");
  return { token, hash: hashToken(token) };
}

export const hashToken = (token: string) =>
  crypto.createHash("sha256").update(token).digest("hex");
