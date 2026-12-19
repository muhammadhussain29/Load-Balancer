import { NextRequest, NextResponse } from "next/server";

const LB_BASE_URL = process.env.LOAD_BALANCER_URL || "http://localhost:9000/api";
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || "";


/**
 * Backend-For-Frontend (BFF) Proxy Route Handler.
 * Routes client-side browser requests to the Load Balancer on port 9000,
 * injecting server-side administrative credentials without exposing them in the client bundle.
 */
async function handleBffRequest(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  const { path } = await context.params;
  const pathStr = (path || []).join("/");
  const search = req.nextUrl.search || "";
  const targetUrl = `${LB_BASE_URL}/${pathStr}${search}`;

  const forwardHeaders = new Headers();

  // Forward client request headers, excluding hop-by-hop & host
  req.headers.forEach((value, key) => {
    const lowerKey = key.toLowerCase();
    if (
      lowerKey !== "host" &&
      lowerKey !== "content-length" &&
      lowerKey !== "connection"
    ) {
      forwardHeaders.set(key, value);
    }
  });

  // Inject server-side secret API key (kept strictly out of browser bundle)
  if (ADMIN_API_KEY && !forwardHeaders.has("x-api-key")) {
    forwardHeaders.set("x-api-key", ADMIN_API_KEY);
  }
  // Recorded in the load balancer's audit log (real user identities arrive with dashboard auth)
  forwardHeaders.set("x-admin-actor", "dashboard");

  const method = req.method;
  const init: RequestInit = {
    method,
    headers: forwardHeaders,
    cache: "no-store",
    // Closing the browser tab aborts the upstream request (ends long-lived streams)
    signal: req.signal,
  };

  // Attach body for mutating requests
  if (method !== "GET" && method !== "HEAD") {
    try {
      const bodyBytes = await req.arrayBuffer();
      if (bodyBytes.byteLength > 0) {
        init.body = bodyBytes;
      }
    } catch {
      // Body absent or empty
    }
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
      // Omit transfer-encoding to avoid duplicate chunking errors in Next.js
      if (key.toLowerCase() !== "transfer-encoding") {
        responseHeaders.set(key, value);
      }
    });

    return new NextResponse(responseBody, {
      status: lbResponse.status,
      statusText: lbResponse.statusText,
      headers: responseHeaders,
    });
  } catch (err: unknown) {
    const errorMessage =
      err instanceof Error ? err.message : "Load Balancer connection failed";
    return NextResponse.json(
      {
        success: false,
        message: `BFF Proxy Error: ${errorMessage}`,
        data: null,
      },
      { status: 502 }
    );
  }
}

export const GET = handleBffRequest;
export const POST = handleBffRequest;
export const PUT = handleBffRequest;
export const DELETE = handleBffRequest;
export const PATCH = handleBffRequest;
export const OPTIONS = handleBffRequest;
