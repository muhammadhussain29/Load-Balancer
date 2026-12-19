import { Router } from "express";
import { handleProxyRequest } from "../proxy/proxyHandler.js";
import { rateLimitMiddleware } from "../middleware/rateLimit.js";

const router = Router();

// Client rate limiting runs before any backend is selected
router.use(rateLimitMiddleware);

// Route all incoming HTTP verbs and subpaths to the reverse proxy handler
router.use(handleProxyRequest);

export default router;
