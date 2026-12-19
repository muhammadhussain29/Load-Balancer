import crypto from "node:crypto";

/**
 * Per-process secret attached to traffic the load balancer generates itself
 * (the load-test engine), so such traffic can bypass client rate limiting.
 * It is random on every start and stripped before requests reach a backend.
 */
export const INTERNAL_TRAFFIC_HEADER = "x-nexus-internal";
export const INTERNAL_TRAFFIC_TOKEN = crypto.randomBytes(24).toString("hex");
