import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { ZodError } from "zod";
import { Prisma } from "../generated/prisma/client.js";
import { HttpError } from "../lib/http.js";
import { logger } from "../lib/logger.js";

function send(res: Response, status: number, code: string, message: string, details?: unknown) {
  res.status(status).json({
    success: false,
    error: details === undefined ? { code, message } : { code, message, details },
  });
}

/** Unknown route → JSON 404 (keeps API responses consistent). */
export function notFoundHandler(req: Request, res: Response) {
  send(res, 404, "ROUTE_NOT_FOUND", `Route ${req.method} ${req.path} does not exist`);
}

function isDatabaseUnavailable(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientInitializationError) return true;
  const text = String((err as Error)?.message ?? "") + String((err as { cause?: unknown })?.cause ?? "");
  return /ECONNREFUSED|ENOTFOUND|Can't reach database|Connection terminated/i.test(text);
}

/** Central error → HTTP mapping. Never leaks stack traces to clients. */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (res.headersSent) return;

  if (err instanceof HttpError) return send(res, err.status, err.code, err.message, err.details);

  if (err instanceof ZodError) {
    return send(
      res,
      400,
      "VALIDATION_ERROR",
      "Request validation failed",
      err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    );
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") return send(res, 409, "CONFLICT", "A record with these values already exists");
    if (err.code === "P2025") return send(res, 404, "NOT_FOUND", "Record not found");
  }

  if (err instanceof multer.MulterError) {
    const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    return send(res, status, "UPLOAD_ERROR", err.message);
  }

  // Malformed JSON body from express.json()
  if ((err as { type?: string })?.type === "entity.parse.failed") {
    return send(res, 400, "INVALID_JSON", "Request body is not valid JSON");
  }
  if ((err as { type?: string })?.type === "entity.too.large") {
    return send(res, 413, "PAYLOAD_TOO_LARGE", "Request body is too large");
  }

  if (isDatabaseUnavailable(err)) {
    logger.error({ err }, "database unavailable");
    return send(res, 503, "DATABASE_UNAVAILABLE", "Database is temporarily unavailable");
  }

  logger.error({ err, path: req.path }, "unhandled error");
  send(res, 500, "INTERNAL_ERROR", "Internal server error");
}
