import { controlPlane } from "../services/controlPlane.js";
import { loadTestEngine } from "../services/loadTestEngine.js";
import { successResponse, errorResponse } from "../utils/response.js";

/**
 * Controller for Load Testing operations.
 */
class LoadTestController {
  /**
   * POST /api/dashboard/load-tests
   * Initiates a new controlled concurrent load test.
   */
  startTest(req, res) {
    try {
      const testRun = loadTestEngine.startTest(req.body || {});
      return successResponse(
        res,
        testRun.getSnapshot(),
        "Load test started successfully",
        201
      );
    } catch (err) {
      if (err.code === "TEST_ALREADY_RUNNING") {
        return res.status(409).json({
          success: false,
          message: err.message,
          data: loadTestEngine.getActiveTestSnapshot()
        });
      }
      if (err.code === "INVALID_CONFIG") {
        return errorResponse(res, err.message, 400);
      }
      return errorResponse(res, `Failed to start load test: ${err.message}`, 500);
    }
  }

  /**
   * GET /api/dashboard/load-tests/:testId
   * Retrieves live metrics, progress, or completed results for a load test.
   */
  getTest(req, res) {
    try {
      const { testId } = req.params;
      if (!testId || typeof testId !== "string") {
        return errorResponse(res, "Parameter 'testId' is required", 400);
      }

      const snapshot = loadTestEngine.getTestSnapshot(testId.trim());
      if (!snapshot) {
        return errorResponse(res, `Load test '${testId}' not found`, 404);
      }

      return successResponse(res, snapshot, "Load test details retrieved successfully", 200);
    } catch (err) {
      return errorResponse(res, `Failed to fetch load test: ${err.message}`, 500);
    }
  }

  /**
   * POST /api/dashboard/load-tests/:testId/stop
   * Halts an active load test.
   */
  stopTest(req, res) {
    try {
      const { testId } = req.params;
      if (!testId || typeof testId !== "string") {
        return errorResponse(res, "Parameter 'testId' is required", 400);
      }

      const snapshot = loadTestEngine.stopTest(testId.trim(), "USER_STOPPED");
      if (!snapshot) {
        return errorResponse(res, `Load test '${testId}' not found`, 404);
      }

      return successResponse(res, snapshot, "Load test stopped successfully", 200);
    } catch (err) {
      return errorResponse(res, `Failed to stop load test: ${err.message}`, 500);
    }
  }

  /**
   * GET /api/dashboard/load-tests
   * Retrieves history of recent load tests.
   */
  async getHistory(req, res) {
    try {
      // Includes finished tests stored by any replica (and before restarts)
      const history = await controlPlane.loadTestHistory(loadTestEngine.getHistory());
      return successResponse(res, history, "Load test history retrieved successfully", 200);
    } catch (err) {
      return errorResponse(res, `Failed to fetch load test history: ${err.message}`, 500);
    }
  }

  /**
   * GET /api/dashboard/load-tests/active
   * Retrieves currently active test, if any.
   */
  getActive(req, res) {
    try {
      const active = loadTestEngine.getActiveTestSnapshot();
      return successResponse(res, active, "Active load test retrieved", 200);
    } catch (err) {
      return errorResponse(res, `Failed to fetch active test: ${err.message}`, 500);
    }
  }
}

export const loadTestController = new LoadTestController();
