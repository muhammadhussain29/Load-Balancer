import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

/** Server-side only helpers for the BFF (never imported by client components). */

export const SESSION_COOKIE = "nexus_session";
export const LB_BASE_URL = process.env.LOAD_BALANCER_URL || "http://localhost:9000/api";

/** Secure cookies need HTTPS; enable with COOKIE_SECURE=true behind TLS. */
const secureCookies = process.env.COOKIE_SECURE === "true";

export function setSessionCookie(res: NextResponse, token: string, maxAgeSeconds: number) {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: secureCookies,
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, sameSite: "strict", secure: secureCookies, path: "/", maxAge: 0 });
}

/**
 * Cross-site request check for state-changing requests: the browser's Origin (or
 * Sec-Fetch-Site) must say the request came from this dashboard. SameSite=Strict cookies
 * already block most CSRF; this is the second layer.
 */
export function isCrossSite(req: NextRequest): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return true;
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

export function clientIp(req: NextRequest): string {
  return (req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown").slice(0, 64);
}

export function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message, data: null }, { status });
}

/** Calls the load balancer's management API with the caller's session. */
export async function lbFetch(path: string, init: RequestInit & { token?: string; ip?: string } = {}) {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  if (init.body) headers.set("content-type", "application/json");
  if (init.token) headers.set("authorization", `Bearer ${init.token}`);
  if (init.ip) headers.set("x-client-ip", init.ip);
  return fetch(`${LB_BASE_URL}${path}`, { ...init, headers, cache: "no-store" });
}
