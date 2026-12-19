import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Stripe-style webhook signatures:
 *   X-Nexus-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
 * The timestamp is part of the signed payload, so a captured request cannot be
 * replayed outside the tolerance window, and the event id makes it idempotent inside it.
 */
export const SIGNATURE_HEADER = "x-nexus-signature";

export function signPayload(secret: string, rawBody: string | Buffer, timestamp = Math.floor(Date.now() / 1000)): string {
  const mac = createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest("hex");
  return `t=${timestamp},v1=${mac}`;
}

export type SignatureCheck =
  | { ok: true; timestamp: number }
  | { ok: false; reason: "missing" | "malformed" | "expired" | "mismatch" };

export function verifySignature(
  secret: string,
  rawBody: Buffer,
  header: string | undefined,
  toleranceSeconds: number,
  now = Math.floor(Date.now() / 1000),
): SignatureCheck {
  if (!header) return { ok: false, reason: "missing" };
  const parts = Object.fromEntries(
    header.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  );
  const timestamp = Number(parts.t);
  if (!Number.isInteger(timestamp) || !/^[0-9a-f]{64}$/.test(parts.v1 ?? "")) {
    return { ok: false, reason: "malformed" };
  }
  if (Math.abs(now - timestamp) > toleranceSeconds) return { ok: false, reason: "expired" };

  const expected = Buffer.from(signPayload(secret, rawBody, timestamp).split("v1=")[1], "hex");
  const provided = Buffer.from(parts.v1, "hex");
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return { ok: false, reason: "mismatch" };
  }
  return { ok: true, timestamp };
}
