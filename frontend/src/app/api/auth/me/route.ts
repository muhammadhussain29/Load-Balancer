import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie, jsonError, lbFetch, SESSION_COOKIE } from "@/lib/server/session";

/** GET /api/auth/me: the signed-in user (401 and the cookie cleared when the session is no longer valid). */
export async function GET(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return jsonError("Not signed in", 401);
  try {
    const res = await lbFetch("/dashboard/auth/me", { token });
    const payload = await res.json().catch(() => null);
    const out = NextResponse.json(payload ?? { success: false, message: "Unexpected response", data: null }, {
      status: res.status,
    });
    if (res.status === 401) clearSessionCookie(out);
    return out;
  } catch {
    return jsonError("The load balancer is unreachable", 502);
  }
}
