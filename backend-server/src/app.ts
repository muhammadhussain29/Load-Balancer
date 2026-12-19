import path from "node:path";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { randomUUID } from "node:crypto";
import swaggerUi from "swagger-ui-express";
import { env } from "./config/env.js";
import { openApiDocument } from "./docs/openapi.js";
import { logger } from "./lib/logger.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { requestContext } from "./middleware/request-context.js";
import { failureInjection, latencyInjection, simulationRouter } from "./middleware/simulation.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { categoriesRouter } from "./modules/categories/categories.routes.js";
import { ordersRouter } from "./modules/orders/orders.routes.js";
import { productsRouter, productsV2Router } from "./modules/products/products.routes.js";
import { systemRouter } from "./modules/system/system.routes.js";
import { usersRouter } from "./modules/users/users.routes.js";
import { graphqlRouter } from "./modules/graphql/graphql.routes.js";
import { jobsRouter } from "./modules/jobs/jobs.routes.js";
import { realtimeRouter } from "./modules/realtime/realtime.routes.js";
import { webhooksRouter } from "./modules/webhooks/webhooks.routes.js";

const QUIET_PATHS = new Set(["/health", "/ready", "/_simulation"]);

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", true); // behind the Nexus load balancer

  app.use(
    helmet({
      contentSecurityPolicy: false, // Swagger UI uses inline scripts
      crossOriginResourcePolicy: { policy: "cross-origin" },
      frameguard: { action: "deny" }, // match the load balancer: API responses are never framed
    }),
  );
  // Webhooks verify signatures over the raw body, so they are mounted before JSON parsing
  app.use(webhooksRouter);
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: true, limit: "1mb" }));
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req.headers["x-request-id"] as string) || randomUUID(),
      autoLogging: { ignore: (req) => QUIET_PATHS.has(req.url?.split("?")[0] ?? "") },
    }),
  );

  // Order matters: simulation control → failure injection → latency → identity headers
  app.use(simulationRouter);
  app.use(failureInjection);
  app.use(latencyInjection);
  app.use(requestContext);

  app.use(systemRouter);
  app.get("/openapi.json", (_req, res) => {
    res.json(openApiDocument());
  });
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApiDocument(), { customSiteTitle: "Nexus Shop API" }));
  app.use(
    "/uploads",
    express.static(path.resolve(env.UPLOAD_DIR), { immutable: true, maxAge: "7d", fallthrough: false }),
  );

  app.use(realtimeRouter); // SSE streams; before /api/orders (which requires a Bearer token)
  app.use(jobsRouter);
  app.use(graphqlRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/categories", categoriesRouter);
  app.use("/api/products", productsRouter);
  app.use("/api/v2/products", productsV2Router);
  app.use("/api/orders", ordersRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
