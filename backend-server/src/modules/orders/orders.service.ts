import type { OrderStatus } from "../../generated/prisma/enums.js";
import { HttpError, badRequest, forbidden, notFound } from "../../lib/http.js";
import { db } from "../../lib/prisma.js";
import type { AuthUser } from "../../middleware/auth.js";

const withItems = { items: { include: { product: true } } } as const;

/** Allowed status transitions (order lifecycle state machine). */
export const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ["PAID", "CANCELLED"],
  PAID: ["SHIPPED", "CANCELLED"],
  SHIPPED: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

/**
 * Places an order atomically: validates products, reserves stock with a conditional
 * decrement (no overselling under concurrency) and snapshots unit prices.
 */
export async function placeOrder(userId: string, items: { productId: string; quantity: number }[]) {
  // Merge duplicate lines for the same product
  const merged = new Map<string, number>();
  for (const { productId, quantity } of items) {
    merged.set(productId, (merged.get(productId) ?? 0) + quantity);
  }

  return db().$transaction(async (tx) => {
    const products = await tx.product.findMany({
      where: { id: { in: [...merged.keys()] }, isActive: true },
    });
    if (products.length !== merged.size) {
      throw badRequest("One or more products do not exist or are no longer available");
    }

    let totalCents = 0;
    for (const product of products) {
      const quantity = merged.get(product.id)!;
      const reserved = await tx.product.updateMany({
        where: { id: product.id, stock: { gte: quantity } },
        data: { stock: { decrement: quantity } },
      });
      if (reserved.count === 0) {
        throw new HttpError(409, "INSUFFICIENT_STOCK", `Not enough stock for '${product.name}'`, {
          productId: product.id,
          available: product.stock,
          requested: quantity,
        });
      }
      totalCents += product.priceCents * quantity;
    }

    return tx.order.create({
      data: {
        userId,
        totalCents,
        items: {
          create: products.map((p) => ({
            productId: p.id,
            quantity: merged.get(p.id)!,
            unitPriceCents: p.priceCents,
          })),
        },
      },
      include: withItems,
    });
  });
}

/**
 * Moves an order to a new status. Admins may perform any valid transition; customers may
 * only cancel their own pending orders. Cancelling returns reserved stock.
 */
export async function changeStatus(orderId: string, next: OrderStatus, actor: AuthUser) {
  return db().$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!order) throw notFound("Order");

    const isAdmin = actor.role === "ADMIN";
    if (!isAdmin && (order.userId !== actor.id || next !== "CANCELLED" || order.status !== "PENDING")) {
      throw forbidden("Customers can only cancel their own pending orders");
    }
    if (!TRANSITIONS[order.status].includes(next)) {
      throw new HttpError(409, "INVALID_TRANSITION", `Cannot move order from ${order.status} to ${next}`, {
        allowed: TRANSITIONS[order.status],
      });
    }

    if (next === "CANCELLED") {
      for (const item of order.items) {
        await tx.product.update({
          where: { id: item.productId },
          data: { stock: { increment: item.quantity } },
        });
      }
    }

    const updated = await tx.order.update({ where: { id: orderId }, data: { status: next }, include: withItems });
    return { order: updated, previousStatus: order.status };
  });
}

export { withItems };
