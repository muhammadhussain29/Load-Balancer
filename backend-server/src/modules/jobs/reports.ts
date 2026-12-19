import { env } from "../../config/env.js";
import { centsToAmount } from "../../lib/http.js";
import { db } from "../../lib/prisma.js";

export interface SalesReportParams {
  from?: string;
  to?: string;
  groupBy: "day" | "category";
}

export interface SalesReport {
  params: SalesReportParams;
  totals: { orders: number; items: number; revenue: number };
  rows: Array<{ key: string; orders: number; items: number; revenue: number }>;
  generatedBy: string;
  generatedAt: string;
  durationMs: number;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Aggregates revenue for non-cancelled orders. Deliberately reports progress in
 * stages (with short pauses) so the asynchronous 202 → poll flow is observable.
 */
export async function buildSalesReport(
  params: SalesReportParams,
  progress: (pct: number) => Promise<unknown> | void,
): Promise<SalesReport> {
  const started = Date.now();
  await progress(5);

  const orders = await db().order.findMany({
    where: {
      status: { not: "CANCELLED" },
      createdAt: {
        ...(params.from ? { gte: new Date(params.from) } : {}),
        ...(params.to ? { lte: new Date(params.to) } : {}),
      },
    },
    include: { items: { include: { product: { include: { category: true } } } } },
  });
  await progress(40);
  await pause(300);

  const buckets = new Map<string, { orders: Set<string>; items: number; cents: number }>();
  for (const order of orders) {
    for (const item of order.items) {
      const key =
        params.groupBy === "category"
          ? (item.product.category?.name ?? "Uncategorised")
          : order.createdAt.toISOString().slice(0, 10);
      const bucket = buckets.get(key) ?? { orders: new Set(), items: 0, cents: 0 };
      bucket.orders.add(order.id);
      bucket.items += item.quantity;
      bucket.cents += item.quantity * item.unitPriceCents;
      buckets.set(key, bucket);
    }
  }
  await progress(75);
  await pause(300);

  const rows = [...buckets.entries()]
    .map(([key, b]) => ({ key, orders: b.orders.size, items: b.items, revenue: centsToAmount(b.cents) }))
    .sort((a, b) => (params.groupBy === "day" ? a.key.localeCompare(b.key) : b.revenue - a.revenue));

  const totalCents = orders.reduce((sum, o) => sum + o.totalCents, 0);
  await progress(100);
  return {
    params,
    totals: {
      orders: orders.length,
      items: rows.reduce((s, r) => s + r.items, 0),
      revenue: centsToAmount(totalCents),
    },
    rows,
    generatedBy: env.SERVER_ID,
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
  };
}
