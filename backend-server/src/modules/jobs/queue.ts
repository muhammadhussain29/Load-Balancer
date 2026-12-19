import { randomUUID } from "node:crypto";
import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../../config/env.js";
import { HttpError } from "../../lib/http.js";
import { logger } from "../../lib/logger.js";
import { buildSalesReport, type SalesReportParams, type SalesReport } from "./reports.js";

/**
 * Background jobs (BullMQ on Redis).
 *
 * Every backend replica runs a worker, so a job enqueued through one replica may be
 * processed by another, and its status can be polled through any replica. BullMQ
 * needs its own connections: blocking commands must never time out
 * (maxRetriesPerRequest: null), unlike the fail-fast cache client.
 */
export const QUEUE_NAME = "reports";
const PREFIX = "nexus:jobs";

let queue: Queue<SalesReportParams & { requestedVia: string }, SalesReport> | null = null;
let worker: Worker | null = null;
const connections: Redis[] = [];

function connection(): Redis {
  const conn = new Redis(env.REDIS_URL!, {
    connectionName: `nexus-shop-${env.SERVER_ID}-jobs`,
    maxRetriesPerRequest: null,
    connectTimeout: 6000,
    retryStrategy: (times) => Math.min(250 * 2 ** Math.min(times, 6), 10000),
  });
  conn.on("error", () => undefined); // reported through queue/worker error events
  connections.push(conn);
  return conn;
}

export function jobsAvailable(): boolean {
  return Boolean(env.REDIS_URL && env.JOBS_ENABLED);
}

function getQueue() {
  if (!jobsAvailable()) {
    throw new HttpError(503, "JOBS_UNAVAILABLE", "Background jobs require Redis (REDIS_URL)");
  }
  if (!queue) {
    queue = new Queue(QUEUE_NAME, {
      connection: connection(),
      prefix: PREFIX,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: { age: 3600, count: 500 },
        removeOnFail: { age: 24 * 3600 },
      },
    });
    queue.on("error", (err) => logger.warn({ err: err.message }, "job queue error"));
  }
  return queue;
}

export async function enqueueSalesReport(params: SalesReportParams): Promise<string> {
  const jobId = randomUUID();
  await getQueue().add("sales-report", { ...params, requestedVia: env.SERVER_ID }, { jobId });
  return jobId;
}

export async function getJob(id: string) {
  const job = await getQueue().getJob(id);
  if (!job) return null;
  const state = await job.getState();
  return {
    id: job.id,
    name: job.name,
    state,
    progress: job.progress,
    attempts: job.attemptsMade,
    requestedVia: job.data.requestedVia,
    processedBy: (job.returnvalue as SalesReport | undefined)?.generatedBy ?? null,
    result: state === "completed" ? job.returnvalue : null,
    failedReason: job.failedReason ?? null,
    createdAt: new Date(job.timestamp).toISOString(),
    startedAt: job.processedOn ? new Date(job.processedOn).toISOString() : null,
    finishedAt: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
  };
}

/** Starts this replica's worker (no-op without Redis). */
export function startJobWorker(): void {
  if (!jobsAvailable() || worker) return;
  worker = new Worker<SalesReportParams, SalesReport>(
    QUEUE_NAME,
    async (job: Job<SalesReportParams, SalesReport>) =>
      buildSalesReport(job.data, (pct) => job.updateProgress(pct)),
    { connection: connection(), prefix: PREFIX, concurrency: 2 },
  );
  worker.on("failed", (job, err) => logger.warn({ jobId: job?.id, err: err.message }, "job failed"));
  worker.on("error", (err) => logger.warn({ err: err.message }, "job worker error"));
  logger.info("job worker started");
}

export async function closeJobs(): Promise<void> {
  await Promise.allSettled([worker?.close(), queue?.close()]);
  await Promise.allSettled(connections.map((c) => c.quit()));
  connections.length = 0;
  worker = null;
  queue = null;
}
