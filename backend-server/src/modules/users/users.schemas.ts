import { paginationQuery, z } from "../../lib/zod.js";

export const listUsersQuery = paginationQuery.extend({
  q: z.string().trim().max(100).optional().openapi({ description: "Search by name or email" }),
  role: z.enum(["CUSTOMER", "ADMIN"]).optional(),
});

export const updateMeBody = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    currentPassword: z.string().optional(),
    newPassword: z.string().min(8).max(128).optional(),
  })
  .refine((b) => !b.newPassword || b.currentPassword, {
    message: "currentPassword is required to set a new password",
    path: ["currentPassword"],
  })
  .openapi("UpdateProfileRequest");

export const updateRoleBody = z
  .object({ role: z.enum(["CUSTOMER", "ADMIN"]) })
  .openapi("UpdateRoleRequest");
