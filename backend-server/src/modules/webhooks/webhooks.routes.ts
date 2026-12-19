import express, { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { invalidate } from "../../lib/cache.js";
import { HttpError, sendOk } from "../../lib/http.js";
import { logger } from "../../lib/logger.js";
import { db } from "../../lib/prisma.js";
import type { AuthUser } from "../../middleware/auth.js";
import { publishOrderEvent } from "../../realtime/orderEvents.js";
import { toOrder } from "../orders/orders.serializer.js";
import { changeStatus } from "../orders/orders.service.js";
import { SIGNATURE_HEADER, verifySignature } from "./signature.js";

/**
 * Payment-provider webhook receiver: POST /api/webhooks/payments
 *
 * 1. Verifies the HMAC signature over the *raw* body (before any JSON parsing).
 * 2. Rejects deliveries outside the timestamp tolerance (replay protection).
 * 3. Records the event id first: a redelivery of the same event is acknowledged
 *    without being applied twice (idempotency), even across replicas.
 * 4. Applies the effect: payment.succeeded → PAID, payment.failed → CANCELLED (restock).
 * Business-level no-ops (unknown order, order not pending) are acknowledged with 200 so
 * the provider stops retrying; infrastructure failures return 5xx so it retries.
 */
export const webhooksRouter = Router();

const eventSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.string().min(1).max(100),
  data: z.object({ orderId: z.string().uuid().optional() }).passthrough().default({}),
});

const SYSTEM_ACTOR: AuthUser = { id: "00000000-0000-0000-0000-000000000000", email: "payments@system", role: "ADMIN" };

const EFFECTS: Record<string, "PAID" | "CANCELLED"> = {
  "payment.succeeded": "PAID",
  "payment.failed": "CANCELLED",
};

webhooksRouter.post(
  "/api/webhooks/payments",
  express.raw({ type: "*/*", limit: "256kb" }),
  async (req, res) => {
    const rawBody: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const check = verifySignature(
      env.WEBHOOK_SECRET,
      rawBody,
      req.header(SIGNATURE_HEADER),
      env.WEBHOOK_TOLERANCE_SECONDS,
    );
    if (!check.ok) {
      throw new HttpError(401, "INVALID_SIGNATURE", `Webhook signature rejected (${check.reason})`);
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody.toString("utf8"));
    } catch {
      throw new HttpError(400, "INVALID_JSON", "Webhook body must be JSON");
    }
    const event = eventSchema.parse(parsedJson);

    // Idempotency: the primary key on the event id makes concurrent redeliveries safe
    try {
      await db().webhookEvent.create({
        data: {
          id: event.id,
          provider: "payments",
          type: event.type,
          payload: parsedJson as object,
          outcome: "processing",
          processedBy: env.SERVER_ID,
        },
      });
    } catch (err) {
      if ((err as { code?: string }).code === "P2002") {
        const previous = await db().webhookEvent.findUnique({ where: { id: event.id } });
        return sendOk(res, { received: true, duplicate: true, outcome: previous?.outcome ?? null });
      }
      throw err;
    }

    let outcome = "ignored: unsupported event type";
    try {
      const target = EFFECTS[event.type];
      if (target && event.data.orderId) {
        const order = await db().order.findUnique({ where: { id: event.data.orderId } });
        if (!order) {
          outcome = "ignored: order not found";
        } else if (order.status !== "PENDING") {
          outcome = `ignored: order is ${order.status}`;
        } else {
          const result = await changeStatus(order.id, target, SYSTEM_ACTOR);
          if (target === "CANCELLED") await invalidate("catalog");
          const dto = toOrder(result.order);
          publishOrderEvent({
            type: "order.status_changed",
            orderId: dto.id,
            userId: dto.userId,
            status: dto.status,
            previousStatus: result.previousStatus,
            total: dto.total,
            itemCount: dto.itemCount,
          });
          outcome = `applied: ${result.previousStatus} -> ${target}`;
        }
      } else if (target) {
        outcome = "ignored: missing data.orderId";
      }
    } catch (err) {
      // Let the provider retry: forget the delivery so the retry is processed
      await db().webhookEvent.delete({ where: { id: event.id } }).catch(() => undefined);
      logger.error({ err, eventId: event.id }, "webhook processing failed");
      throw err;
    }

    await db().webhookEvent.update({ where: { id: event.id }, data: { outcome } });
    sendOk(res, { received: true, duplicate: false, outcome });
  },
);
