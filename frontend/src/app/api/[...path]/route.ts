import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie, isCrossSite, jsonError, LB_BASE_URL, SESSION_COOKIE } from "@/lib/server/session";

/**
 * Backend-for-Frontend proxy: browser calls to /api/* go to the load balancer's
 * management API with the user's session (from the HttpOnly cookie) as a bearer token.
 * Browser cookies and any credentials the browser tries to send are not forwarded.
 * The session is checked here, not only in proxy.ts, so no request reaches the load
 * balancer without one.
 */
const FORWARDED_REQUEST_HEADERS = ["accept", "content-type", "x-client", "last-event-id", "user-agent"];

async function handleBffRequest(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const method = req.method;
  if (method !== "GET" && method !== "HEAD" && isCrossSite(req)) {
    return jsonError("Cross-site request rejected", 403);
  }
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return jsonError("Not signed in", 401);

  const targetUrl = `${LB_BASE_URL}/${(path || []).map(encodeURIComponent).join("/")}${req.nextUrl.search || ""}`;
  const forwardHeaders = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = req.headers.get(name);
    if (value) forwardHeaders.set(name, value);
  }
  forwardHeaders.set("authorization", `Bearer ${token}`);

  const init: RequestInit = {
    method,
    headers: forwardHeaders,
    cache: "no-store",
    // Closing the browser tab aborts the upstream request (ends long-lived streams)
    signal: req.signal,
  };
  if (method !== "GET" && method !== "HEAD") {
    const bodyBytes = await req.arrayBuffer().catch(() => new ArrayBuffer(0));
    if (bodyBytes.byteLength > 0) init.body = bodyBytes;
  }

  try {
    const lbResponse = await fetch(targetUrl, init);

    // Server-Sent Events: pass the body through as a stream (buffering would never finish)
    if (lbResponse.headers.get("content-type")?.startsWith("text/event-stream") && lbResponse.body) {
      return new Response(lbResponse.body, {
        status: lbResponse.status,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        },
      });
    }

    const responseBody = await lbResponse.arrayBuffer();
    const responseHeaders = new Headers();
    lbResponse.headers.forEach((value, key) => {
      const k = key.toLowerCase();
      // Transfer framing is Next's job; never pass cookies from upstream
      if (k !== "transfer-encoding" && k !== "set-cookie" && k !== "content-encoding" && k !== "content-length") {
        responseHeaders.set(key, value);
      }
    });
    const out = new NextResponse(responseBody, {
      status: lbResponse.status,
      statusText: lbResponse.statusText,
      headers: responseHeaders,
    });
    // An expired or revoked session: drop the cookie so the next navigation goes to /login
    if (lbResponse.status === 401) clearSessionCookie(out);
    return out;
  } catch (err: unknown) {
    if (req.signal.aborted) return new Response(null, { status: 499 });
    const errorMessage = err instanceof Error ? err.message : "Load Balancer connection failed";
    return NextResponse.json({ success: false, message: `BFF Proxy Error: ${errorMessage}`, data: null }, { status: 502 });
  }
}

export const GET = handleBffRequest;
export const POST = handleBffRequest;
export const PUT = handleBffRequest;
export const DELETE = handleBffRequest;
export const PATCH = handleBffRequest;
