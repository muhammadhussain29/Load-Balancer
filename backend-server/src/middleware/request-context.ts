import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";

/** Echoes the load balancer's request id and identifies which replica served the request. */
export function requestContext(req: Request, res: Response, next: NextFunction) {
  const requestId = req.headers["x-request-id"];
  if (typeof requestId === "string") res.setHeader("x-request-id", requestId);
  res.setHeader("x-served-by", env.SERVER_ID);
  next();
}
