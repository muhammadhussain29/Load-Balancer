#!/usr/bin/env node
/**
 * Sends a signed payment webhook, like a payment provider would.
 *
 *   node scripts/send-webhook.mjs --order <orderId> [--type payment.succeeded|payment.failed]
 *                                 [--id evt_123] [--url http://localhost:9000/api/webhooks/payments]
 *
 * WEBHOOK_SECRET is read from the environment or the root .env file.
 * Re-run with the same --id to see idempotent redelivery handling.
 */
import { createHmac, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, i, all) => {
    if (arg.startsWith("--")) pairs.push([arg.slice(2), all[i + 1]]);
    return pairs;
  }, []),
);

let secret = process.env.WEBHOOK_SECRET;
if (!secret && existsSync(".env")) {
  secret = /^WEBHOOK_SECRET=(.*)$/m.exec(readFileSync(".env", "utf8"))?.[1]?.trim();
}
if (!secret) {
  console.error("WEBHOOK_SECRET not found (set it in the environment or .env)");
  process.exit(1);
}
if (!args.order) {
  console.error("Usage: node scripts/send-webhook.mjs --order <orderId> [--type payment.succeeded] [--id evt_x]");
  process.exit(1);
}

const url = args.url ?? "http://localhost:9000/api/webhooks/payments";
const event = {
  id: args.id ?? `evt_${randomUUID()}`,
  type: args.type ?? "payment.succeeded",
  created: new Date().toISOString(),
  data: { orderId: args.order },
};
const body = JSON.stringify(event);
const t = Math.floor(Date.now() / 1000);
const signature = `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;

const res = await fetch(url, {
  method: "POST",
  headers: { "content-type": "application/json", "x-nexus-signature": signature },
  body,
});
console.log(`${res.status} via ${res.headers.get("x-served-by") ?? "?"} (event ${event.id})`);
console.log(JSON.stringify(await res.json(), null, 2));
process.exitCode = res.ok ? 0 : 1;
