import { Router } from "express";
import { z } from "zod";
import { notFound, sendOk } from "../../lib/http.js";
import { requireRole } from "../../middleware/auth.js";
import { enqueueSalesReport, getJob } from "./queue.js";

export const jobsRouter = Router();

export const salesReportBody = z
  .object({
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    groupBy: z.enum(["day", "category"]).default("day"),
  })
  .refine((v) => !v.from || !v.to || new Date(v.from) <= new Date(v.to), {
    message: "'from' must be before 'to'",
  });

/** Starts an asynchronous sales report: 202 Accepted + Location of the job resource. */
jobsRouter.post("/api/reports/sales", requireRole("ADMIN"), async (req, res) => {
  const params = salesReportBody.parse(req.body ?? {});
  const jobId = await enqueueSalesReport(params);
  const statusUrl = `/api/jobs/${jobId}`;
  res.location(statusUrl);
  sendOk(res, { jobId, state: "waiting", statusUrl }, undefined, 202);
});

/** Job status for polling (works through any replica: state lives in Redis). */
jobsRouter.get("/api/jobs/:id", requireRole("ADMIN"), async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  const job = await getJob(id);
  if (!job) throw notFound("Job");
  if (job.state !== "completed" && job.state !== "failed") res.setHeader("Retry-After", "1");
  sendOk(res, job);
});
