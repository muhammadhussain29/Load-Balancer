import { beforeAll, describe, expect, it } from "vitest";
import { env } from "../src/config/env.js";
import { db } from "../src/lib/prisma.js";
import { signPayload, verifySignature } from "../src/modules/webhooks/signature.js";
import { api, createCatalogue, createUser, resetDatabase } from "./helpers.js";

let catalogue: Awaited<ReturnType<typeof createCatalogue>>;
let customer: Awaited<ReturnType<typeof createUser>>;

beforeAll(async () => {
  await resetDatabase();
  catalogue = await createCatalogue();
  customer = await createUser();
});

let eventCounter = 0;
function deliver(event: object, opts: { secret?: string; timestamp?: number; tamper?: boolean } = {}) {
  const body = JSON.stringify(event);
  const signature = signPayload(opts.secret ?? env.WEBHOOK_SECRET, body, opts.timestamp);
  return api()
    .post("/api/webhooks/payments")
    .set("Content-Type", "application/json")
    .set("X-Nexus-Signature", signature)
    .send(opts.tamper ? body.replace("succeeded", "failed") : body);
}

async function newOrder(quantity = 2) {
  const res = await api()
    .post("/api/orders")
    .set(customer.auth)
    .send({ items: [{ productId: catalogue.products.cheap.id, quantity }] });
  return res.body.data.id as string;
}

describe("signature scheme", () => {
  it("verifies, and rejects tampering, wrong secrets and stale timestamps", () => {
    const body = Buffer.from('{"a":1}');
    const header = signPayload("secret-secret-secret", body, 1_000_000);
    expect(verifySignature("secret-secret-secret", body, header, 300, 1_000_100).ok).toBe(true);
    expect(verifySignature("secret-secret-secret", Buffer.from('{"a":2}'), header, 300, 1_000_100)).toMatchObject({ reason: "mismatch" });
    expect(verifySignature("other-secret-value!!", body, header, 300, 1_000_100)).toMatchObject({ reason: "mismatch" });
    expect(verifySignature("secret-secret-secret", body, header, 300, 1_001_000)).toMatchObject({ reason: "expired" });
    expect(verifySignature("secret-secret-secret", body, "t=1,v1=zz", 300)).toMatchObject({ reason: "malformed" });
    expect(verifySignature("secret-secret-secret", body, undefined, 300)).toMatchObject({ reason: "missing" });
  });
});

describe("POST /api/webhooks/payments", () => {
  it("marks a pending order PAID on payment.succeeded", async () => {
    const orderId = await newOrder();
    const res = await deliver({ id: `evt_${++eventCounter}`, type: "payment.succeeded", data: { orderId } });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ duplicate: false, outcome: "applied: PENDING -> PAID" });
    expect((await db().order.findUnique({ where: { id: orderId } }))!.status).toBe("PAID");
  });

  it("is idempotent: a redelivered event is acknowledged but not re-applied", async () => {
    const orderId = await newOrder();
    const event = { id: `evt_${++eventCounter}`, type: "payment.failed", data: { orderId } };
    const stockBefore = (await db().product.findUnique({ where: { id: catalogue.products.cheap.id } }))!.stock;

    const results = await Promise.all([deliver(event), deliver(event), deliver(event)]);
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(results.filter((r) => r.body.data.duplicate === false)).toHaveLength(1);

    // Cancelled exactly once: stock restored by exactly the ordered quantity
    const stockAfter = (await db().product.findUnique({ where: { id: catalogue.products.cheap.id } }))!.stock;
    expect(stockAfter).toBe(stockBefore + 2);
    expect((await db().order.findUnique({ where: { id: orderId } }))!.status).toBe("CANCELLED");
  });

  it("rejects bad signatures, tampered bodies and replays outside the window", async () => {
    const event = { id: `evt_${++eventCounter}`, type: "payment.succeeded", data: {} };
    expect((await deliver(event, { secret: "wrong-secret-value!!" })).status).toBe(401);
    expect((await deliver(event, { tamper: true })).status).toBe(401);
    const stale = await deliver(event, { timestamp: Math.floor(Date.now() / 1000) - 3600 });
    expect(stale.status).toBe(401);
    expect(stale.body.error.code).toBe("INVALID_SIGNATURE");
    const unsigned = await api().post("/api/webhooks/payments").send(event);
    expect(unsigned.status).toBe(401);
    // Nothing was recorded for rejected deliveries
    expect(await db().webhookEvent.findUnique({ where: { id: event.id } })).toBeNull();
  });

  it("acknowledges business no-ops so the provider stops retrying", async () => {
    const missing = await deliver({
      id: `evt_${++eventCounter}`,
      type: "payment.succeeded",
      data: { orderId: "00000000-0000-4000-8000-000000000000" },
    });
    expect(missing.body.data.outcome).toBe("ignored: order not found");

    const paidOrder = await newOrder(1);
    await deliver({ id: `evt_${++eventCounter}`, type: "payment.succeeded", data: { orderId: paidOrder } });
    const again = await deliver({ id: `evt_${++eventCounter}`, type: "payment.failed", data: { orderId: paidOrder } });
    expect(again.body.data.outcome).toBe("ignored: order is PAID");

    const unknown = await deliver({ id: `evt_${++eventCounter}`, type: "refund.created", data: {} });
    expect(unknown.body.data.outcome).toBe("ignored: unsupported event type");
  });

  it("validates the event envelope", async () => {
    const res = await deliver({ type: "payment.succeeded" });
    expect(res.status).toBe(400);
  });
});
