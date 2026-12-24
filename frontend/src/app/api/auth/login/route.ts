import { NextRequest, NextResponse } from "next/server";
import { clientIp, isCrossSite, jsonError, lbFetch, setSessionCookie } from "@/lib/server/session";

/** POST /api/auth/login: verifies credentials with the load balancer and sets the session cookie. */
export async function POST(req: NextRequest) {
  if (isCrossSite(req)) return jsonError("Cross-site request rejected", 403);
  let body: { username?: unknown; password?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonError("Invalid request body", 400);
  }
  try {
    const res = await lbFetch("/dashboard/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: body.username, password: body.password }),
      ip: clientIp(req),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.data?.token) {
      const out = NextResponse.json(
        { success: false, message: payload?.message ?? "Sign-in failed", data: payload?.data ?? null },
        { status: res.status === 200 ? 502 : res.status }
      );
      const retry = res.headers.get("retry-after");
      if (retry) out.headers.set("retry-after", retry);
      return out;
    }
    // The token never reaches browser JavaScript
    const out = NextResponse.json({ success: true, message: "Signed in", data: { user: payload.data.user } });
    setSessionCookie(out, payload.data.token, payload.data.expires_in);
    return out;
  } catch {
    return jsonError("The load balancer is unreachable", 502);
  }
}
