import { z } from "../../lib/zod.js";

export const registerBody = z
  .object({
    email: z.string().email().toLowerCase().openapi({ example: "jane@example.com" }),
    name: z.string().trim().min(2).max(80).openapi({ example: "Jane Doe" }),
    password: z.string().min(8).max(128).openapi({ example: "Sup3rSecret!" }),
  })
  .openapi("RegisterRequest");

export const loginBody = z
  .object({
    email: z.string().email().toLowerCase().openapi({ example: "admin@nexus.dev" }),
    password: z.string().min(1).openapi({ example: "your-password" }),
  })
  .openapi("LoginRequest");

export const refreshBody = z
  .object({ refreshToken: z.string().min(20) })
  .openapi("RefreshRequest");

export const publicUser = z
  .object({
    id: z.string().uuid(),
    email: z.string().email(),
    name: z.string(),
    role: z.enum(["CUSTOMER", "ADMIN"]),
    createdAt: z.string().datetime(),
  })
  .openapi("User");

export const authResponse = z
  .object({
    user: publicUser,
    accessToken: z.string(),
    refreshToken: z.string(),
    tokenType: z.literal("Bearer"),
    expiresIn: z.number().openapi({ description: "Access token lifetime in seconds" }),
  })
  .openapi("AuthTokens");
