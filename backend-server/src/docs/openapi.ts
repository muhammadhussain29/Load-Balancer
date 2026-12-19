import { OpenAPIRegistry, OpenApiGeneratorV31, type RouteConfig } from "@asteasolutions/zod-to-openapi";
import { authResponse, loginBody, publicUser, refreshBody, registerBody } from "../modules/auth/auth.schemas.js";
import { createOrderBody, listOrdersQuery, updateStatusBody } from "../modules/orders/orders.schemas.js";
import {
  createProductBody,
  createReviewBody,
  listProductsQuery,
  listProductsV2Query,
  updateProductBody,
} from "../modules/products/products.schemas.js";
import { listUsersQuery, updateMeBody, updateRoleBody } from "../modules/users/users.schemas.js";
import { paginationQuery, uuidParam, z } from "../lib/zod.js";
import { salesReportBody } from "../modules/jobs/jobs.routes.js";

const registry = new OpenAPIRegistry();

registry.registerComponent("securitySchemes", "bearerAuth", {
  type: "http",
  scheme: "bearer",
  bearerFormat: "JWT",
});

const errorEnvelope = z
  .object({
    success: z.literal(false),
    error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
  })
  .openapi("Error");

const ok = (data: z.ZodTypeAny = z.unknown()) => z.object({ success: z.literal(true), data, meta: z.unknown().optional() });

type Method = RouteConfig["method"];
interface Doc {
  summary: string;
  tag: string;
  auth?: "user" | "admin";
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodTypeAny;
  response?: z.ZodTypeAny;
  status?: number;
  description?: string;
}

function route(method: Method, path: string, d: Doc) {
  const status = d.status ?? 200;
  registry.registerPath({
    method,
    path,
    summary: d.summary,
    description: d.description ?? (d.auth === "admin" ? "Requires an ADMIN access token." : undefined),
    tags: [d.tag],
    security: d.auth ? [{ bearerAuth: [] }] : undefined,
    request: {
      params: d.params,
      query: d.query,
      body: d.body ? { content: { "application/json": { schema: d.body } } } : undefined,
    },
    responses: {
      [status]:
        status === 204
          ? { description: "No content" }
          : { description: "Success", content: { "application/json": { schema: ok(d.response) } } },
      400: { description: "Validation error", content: { "application/json": { schema: errorEnvelope } } },
      ...(d.auth ? { 401: { description: "Missing or invalid token" } } : {}),
      ...(d.auth === "admin" ? { 403: { description: "Insufficient role" } } : {}),
    },
  });
}

const slugParam = z.object({ slug: z.string() });
const idOrSlug = z.object({ idOrSlug: z.string().openapi({ description: "Product UUID or slug" }) });

// System
route("get", "/health", { summary: "Liveness probe (used by the load balancer)", tag: "System" });
route("get", "/ready", { summary: "Readiness probe (checks the database)", tag: "System" });
route("get", "/api/system/info", { summary: "Replica identity and runtime info", tag: "System" });
route("get", "/api/test", { summary: "Echo request as seen by the backend (all methods)", tag: "System" });

// Auth
route("post", "/api/auth/register", { summary: "Create an account", tag: "Auth", body: registerBody, response: authResponse, status: 201 });
route("post", "/api/auth/login", { summary: "Log in with email and password", tag: "Auth", body: loginBody, response: authResponse });
route("post", "/api/auth/refresh", { summary: "Rotate a refresh token", tag: "Auth", body: refreshBody, response: authResponse });
route("post", "/api/auth/logout", { summary: "Revoke a refresh token", tag: "Auth", body: refreshBody, status: 204 });
route("get", "/api/auth/me", { summary: "Current user", tag: "Auth", auth: "user", response: publicUser });

// Users
route("get", "/api/users/me", { summary: "Own profile", tag: "Users", auth: "user", response: publicUser });
route("patch", "/api/users/me", { summary: "Update own profile / password", tag: "Users", auth: "user", body: updateMeBody, response: publicUser });
route("get", "/api/users", { summary: "List users", tag: "Users", auth: "admin", query: listUsersQuery, response: z.array(publicUser) });
route("get", "/api/users/{id}", { summary: "Get user (self or admin)", tag: "Users", auth: "user", params: uuidParam, response: publicUser });
route("patch", "/api/users/{id}/role", { summary: "Change a user's role", tag: "Users", auth: "admin", params: uuidParam, body: updateRoleBody, response: publicUser });
route("delete", "/api/users/{id}", { summary: "Delete a user", tag: "Users", auth: "admin", params: uuidParam, status: 204 });
route("get", "/api/users/{id}/orders", { summary: "A user's orders (self or admin)", tag: "Users", auth: "user", params: uuidParam, query: paginationQuery });

// Catalogue
route("get", "/api/categories", { summary: "List categories with product counts", tag: "Catalogue" });
route("get", "/api/categories/{slug}", { summary: "Get a category", tag: "Catalogue", params: slugParam });
route("get", "/api/products", {
  summary: "List products (filter, search, sort, paginate)",
  tag: "Catalogue",
  query: listProductsQuery,
  description: "Send `x-version: v2` to receive the v2 representation. The load balancer routes v2 traffic to the `special` backend group.",
});
route("get", "/api/products/{idOrSlug}", { summary: "Get a product by id or slug", tag: "Catalogue", params: idOrSlug });
route("post", "/api/products", { summary: "Create a product", tag: "Catalogue", auth: "admin", body: createProductBody, status: 201 });
route("patch", "/api/products/{id}", { summary: "Update a product", tag: "Catalogue", auth: "admin", params: uuidParam, body: updateProductBody });
route("delete", "/api/products/{id}", { summary: "Archive a product (soft delete)", tag: "Catalogue", auth: "admin", params: uuidParam, status: 204 });
route("post", "/api/products/{id}/image", {
  summary: "Upload a product image (multipart field `image`)",
  tag: "Catalogue",
  auth: "admin",
  params: uuidParam,
});
route("get", "/api/products/{id}/reviews", { summary: "List reviews", tag: "Reviews", params: uuidParam, query: paginationQuery });
route("post", "/api/products/{id}/reviews", { summary: "Review a product (one per user)", tag: "Reviews", auth: "user", params: uuidParam, body: createReviewBody, status: 201 });
route("get", "/api/v2/products", { summary: "List products — v2 (cursor pagination)", tag: "Catalogue v2", query: listProductsV2Query });

// Orders
route("post", "/api/orders", { summary: "Place an order (atomic stock reservation)", tag: "Orders", auth: "user", body: createOrderBody, status: 201 });
route("get", "/api/orders", { summary: "List orders (own, or all for admins)", tag: "Orders", auth: "user", query: listOrdersQuery });
route("get", "/api/orders/{id}", { summary: "Get an order", tag: "Orders", auth: "user", params: uuidParam });
route("patch", "/api/orders/{id}/status", {
  summary: "Change order status",
  tag: "Orders",
  auth: "user",
  params: uuidParam,
  body: updateStatusBody,
  description: "Admins: any valid transition (PENDING→PAID→SHIPPED→DELIVERED, PENDING|PAID→CANCELLED). Customers: cancel own PENDING orders.",
});

// Realtime (streaming endpoints; responses are text/event-stream)
route("get", "/api/ticker/stream", {
  summary: "Live price ticker (Server-Sent Events)",
  tag: "Realtime",
  description:
    "`text/event-stream` with `welcome` and `tick` events. Same feed as the WebSocket endpoint `ws://<host>/ws/ticker` (client messages: `{type:'ping'}`, `{type:'subscribe', symbols:[...]}`). One replica produces ticks (Redis lease); every replica fans them out.",
});
route("post", "/api/orders/stream-ticket", {
  summary: "Exchange an access token for a single-use EventSource ticket (60 s)",
  tag: "Realtime",
  auth: "user",
  status: 201,
});
route("get", "/api/orders/stream", {
  summary: "Order events (Server-Sent Events)",
  tag: "Realtime",
  query: z.object({ ticket: z.string().optional().openapi({ description: "Single-use ticket (alternative to a Bearer token)" }) }),
  description:
    "`order.created` and `order.status_changed` events from every replica (Redis pub/sub). Admins receive all orders, customers their own. Authenticate with a Bearer token or `?ticket=`.",
});
route("get", "/api/realtime/status", { summary: "Connected realtime clients on this replica, bus mode, ticker leadership", tag: "Realtime" });

// Webhooks
route("post", "/api/webhooks/payments", {
  summary: "Payment provider webhook (HMAC-signed, idempotent)",
  tag: "Webhooks",
  body: z.object({
    id: z.string().openapi({ example: "evt_123" }),
    type: z.string().openapi({ example: "payment.succeeded" }),
    data: z.object({ orderId: z.string().uuid().optional() }),
  }),
  description:
    "Header `X-Nexus-Signature: t=<unix>,v1=<hex HMAC-SHA256(WEBHOOK_SECRET, \"<t>.<raw body>\")>`; deliveries older than 5 minutes are rejected. `payment.succeeded` → PAID, `payment.failed` → CANCELLED (restock). Redeliveries of the same event id are acknowledged without being applied again. Sign test events with `node scripts/send-webhook.mjs`.",
});

// Jobs
route("post", "/api/reports/sales", {
  summary: "Start an asynchronous sales report (202 Accepted + Location)",
  tag: "Jobs",
  auth: "admin",
  body: salesReportBody,
  status: 202,
  description: "Queued on BullMQ (Redis) and processed by any replica's worker. Poll the returned `statusUrl`.",
});
route("get", "/api/jobs/{id}", { summary: "Job status, progress and result", tag: "Jobs", auth: "admin", params: uuidParam });

// GraphQL
route("post", "/graphql", {
  summary: "GraphQL (read-only catalogue, `me`, `user` with RBAC; max depth 6)",
  tag: "GraphQL",
  body: z.object({ query: z.string().openapi({ example: "{ products(first: 3) { nodes { name price category { name } } } }" }), variables: z.record(z.string(), z.unknown()).optional() }),
  description: "GraphQL over HTTP. `GET /graphql?query=...` is also supported. Send a Bearer token to resolve `me`/`user`.",
});

let cached: object | null = null;

export function openApiDocument() {
  cached ??= new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: "3.1.0",
    info: {
      title: "Nexus Shop API",
      version: "2.1.0",
      description:
        "E-commerce API served by three replicas behind the Nexus load balancer. Every response carries `x-served-by` so you can watch requests rotate.",
    },
    servers: [{ url: "/", description: "Through the load balancer (or a replica directly)" }],
  });
  return cached;
}
