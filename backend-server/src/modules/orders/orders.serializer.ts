import type { Order, OrderItem, Product } from "../../generated/prisma/client.js";
import { centsToAmount } from "../../lib/http.js";

type OrderWithItems = Order & { items: (OrderItem & { product: Product })[] };

export function toOrder(o: OrderWithItems) {
  return {
    id: o.id,
    userId: o.userId,
    status: o.status,
    total: centsToAmount(o.totalCents),
    totalCents: o.totalCents,
    itemCount: o.items.reduce((sum, i) => sum + i.quantity, 0),
    items: o.items.map((i) => ({
      productId: i.productId,
      name: i.product.name,
      sku: i.product.sku,
      quantity: i.quantity,
      unitPrice: centsToAmount(i.unitPriceCents),
      lineTotal: centsToAmount(i.unitPriceCents * i.quantity),
    })),
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  };
}
