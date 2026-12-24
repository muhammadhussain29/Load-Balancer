import { Router } from "express";
import { shutdownManager } from "../core/shutdownManager.js";
import { dashboardController } from "../controllers/dashboardController.js";
import { loadTestController } from "../controllers/loadTestController.js";
import { routingController } from "../controllers/routingController.js";
import { managementAuth, requireAdminAuth } from "../middleware/auth.js";
import { authController } from "../controllers/authController.js";
import { systemController } from "../controllers/systemController.js";
import { clusterController } from "../controllers/clusterController.js";
import { controlPlane } from "../services/controlPlane.js";
import { collectTopics, dashboardStream } from "../services/dashboardStream.js";

const router = Router();

// Liveness of this load balancer (unauthenticated, reveals nothing): container health checks
router.get("/health", (req, res) => {
  const draining = shutdownManager.isShuttingDown;
  res.status(draining ? 503 : 200).json({ status: draining ? "draining" : "ok" });
});

// Self-service authentication (verifies its own credentials)
router.post("/auth/login", (req, res) => authController.login(req, res));
router.post("/auth/password", (req, res) => authController.changeOwnPassword(req, res));

// Everything below needs credentials (an API key or a dashboard session); changes need
// the admin role. Viewers get read-only access.
router.use(managementAuth);

// Every mutating request: persisted (Postgres) with an audit-log row, then announced
// to the other replicas and the cluster event feed
router.use(controlPlane.middleware());

// Live dashboard feed (Server-Sent Events): replaces client-side polling
router.get("/stream", (req, res) => dashboardStream.handle(req, res));
// The same topics in one response: the dashboard's polling fallback when streaming fails
router.get("/snapshot", (req, res) => res.json({ success: true, message: "Snapshot", data: collectTopics() }));
router.get("/audit", (req, res) => clusterController.getAudit(req, res));

router.get("/auth/me", (req, res) => authController.me(req, res));
router.get("/users", requireAdminAuth, (req, res) => authController.listUsers(req, res));
router.post("/users", requireAdminAuth, (req, res) => authController.createUser(req, res));
router.put("/users/:username", requireAdminAuth, (req, res) => authController.updateUser(req, res));
router.delete("/users/:username", requireAdminAuth, (req, res) => authController.deleteUser(req, res));

// Effective (non-secret) configuration and security posture
router.get("/system", (req, res) => systemController.getSystem(req, res));
router.get("/health-history", (req, res) => systemController.getHealthHistory(req, res));
router.get("/request-log", (req, res) => systemController.getRequestLog(req, res));
router.get("/metrics/history", (req, res) => systemController.getMetricsHistory(req, res));

// Read-only Telemetry and Reporting
router.get("/overview", (req, res) => dashboardController.getOverview(req, res));
router.get("/servers", (req, res) => dashboardController.getServers(req, res));
router.get("/metrics", (req, res) => dashboardController.getMetrics(req, res));
router.get("/requests", (req, res) => dashboardController.getRequests(req, res));
router.get("/algorithm", (req, res) => dashboardController.getAlgorithm(req, res));
router.get("/load-tests", (req, res) => loadTestController.getHistory(req, res));
router.get("/load-tests/active", (req, res) => loadTestController.getActive(req, res));
router.get("/load-tests/:testId", (req, res) => loadTestController.getTest(req, res));
router.get("/routes", (req, res) => routingController.getRules(req, res));
router.get("/routes/:id", (req, res) => routingController.getRuleById(req, res));
router.get("/backend-groups", (req, res) => routingController.getBackendGroups(req, res));
router.get("/events", (req, res) => clusterController.getEvents(req, res));
router.get("/rate-limit", (req, res) => clusterController.getRateLimit(req, res));
router.get("/cluster", (req, res) => clusterController.getCluster(req, res));
router.get("/servers/:serverId/simulation", (req, res) =>
  dashboardController.getServerSimulation(req, res)
);

// Protected Administrative Operations (Authentication Required)
// Dynamic Server Pool Management
router.post("/servers", requireAdminAuth, (req, res) => dashboardController.addServer(req, res));
router.put("/servers/:serverId", requireAdminAuth, (req, res) =>
  dashboardController.updateServer(req, res)
);
router.delete("/servers/:serverId", requireAdminAuth, (req, res) =>
  dashboardController.deleteServer(req, res)
);

// Server Administrative State (enable/disable/drain/circuit-breaker)
router.post("/servers/:serverId/enable", requireAdminAuth, (req, res) =>
  dashboardController.enableServer(req, res)
);
router.post("/servers/:serverId/disable", requireAdminAuth, (req, res) =>
  dashboardController.disableServer(req, res)
);
router.post("/servers/:serverId/drain", requireAdminAuth, (req, res) =>
  dashboardController.drainServer(req, res)
);
router.post("/servers/:serverId/undrain", requireAdminAuth, (req, res) =>
  dashboardController.undrainServer(req, res)
);
router.post("/servers/:serverId/circuit-breaker/reset", requireAdminAuth, (req, res) =>
  dashboardController.resetCircuitBreaker(req, res)
);

// Server Behavior Simulation Operations
router.post("/servers/:serverId/simulation", requireAdminAuth, (req, res) =>
  dashboardController.setServerSimulation(req, res)
);

// Balancing Algorithm Configuration (Protected)
router.post("/algorithm", requireAdminAuth, (req, res) =>
  dashboardController.setAlgorithm(req, res)
);
router.put("/algorithm", requireAdminAuth, (req, res) =>
  dashboardController.setAlgorithm(req, res)
);

// Controlled Load Testing Engine (Protected)
router.post("/load-tests", requireAdminAuth, (req, res) =>
  loadTestController.startTest(req, res)
);
router.post("/load-tests/:testId/stop", requireAdminAuth, (req, res) =>
  loadTestController.stopTest(req, res)
);

// Advanced Routing & Session Affinity Management (Protected)
router.post("/routes", requireAdminAuth, (req, res) =>
  routingController.createRule(req, res)
);
router.put("/routes/:id", requireAdminAuth, (req, res) =>
  routingController.updateRule(req, res)
);
router.delete("/routes/:id", requireAdminAuth, (req, res) =>
  routingController.deleteRule(req, res)
);
router.post("/routes/reorder", requireAdminAuth, (req, res) =>
  routingController.reorderRules(req, res)
);
router.post("/backend-groups", requireAdminAuth, (req, res) =>
  routingController.createBackendGroup(req, res)
);
router.put("/backend-groups/:name", requireAdminAuth, (req, res) =>
  routingController.updateBackendGroup(req, res)
);
router.delete("/backend-groups/:name", requireAdminAuth, (req, res) =>
  routingController.deleteBackendGroup(req, res)
);

// Shared rate-limit policy (applied to every replica through the event bus)
router.put("/rate-limit", requireAdminAuth, (req, res) =>
  clusterController.updateRateLimit(req, res)
);

export default router;
