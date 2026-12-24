import { NextRequest, NextResponse } from "next/server";
import { isCrossSite, jsonError, lbFetch, SESSION_COOKIE, setSessionCookie } from "@/lib/server/session";

/** POST /api/auth/password: changes the signed-in user's password and swaps in the new session. */
export async function POST(req: NextRequest) {
  if (isCrossSite(req)) return jsonError("Cross-site request rejected", 403);
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return jsonError("Not signed in", 401);
  const body = await req.text();
  try {
    const res = await lbFetch("/dashboard/auth/password", { method: "POST", body, token });
    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.data?.token) {
      return NextResponse.json(payload ?? { success: false, message: "Password change failed", data: null }, {
        status: res.ok ? 502 : res.status,
      });
    }
    const out = NextResponse.json({ success: true, message: "Password changed", data: { user: payload.data.user } });
    setSessionCookie(out, payload.data.token, payload.data.expires_in);
    return out;
  } catch {
    return jsonError("The load balancer is unreachable", 502);
  }
}
