import { paginationQuery, z } from "../../lib/zod.js";

export const orderStatus = z.enum(["PENDING", "PAID", "SHIPPED", "DELIVERED", "CANCELLED"]);

export const createOrderBody = z
  .object({
    items: z
      .array(
        z.object({
          productId: z.string().uuid(),
          quantity: z.number().int().min(1).max(50),
        }),
      )
      .min(1)
      .max(20),
  })
  .openapi("CreateOrderRequest");

export const listOrdersQuery = paginationQuery.extend({
  status: orderStatus.optional(),
  userId: z.string().uuid().optional().openapi({ description: "Admin only: filter by customer" }),
});

export const updateStatusBody = z.object({ status: orderStatus }).openapi("UpdateOrderStatusRequest");
