import { Router } from "express";
import { handleProxyRequest } from "../proxy/proxyHandler.js";

const router = Router();

// Route all incoming HTTP verbs and subpaths to the reverse proxy handler
router.use(handleProxyRequest);

export default router;
