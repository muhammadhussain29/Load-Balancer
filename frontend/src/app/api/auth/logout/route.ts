import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie, isCrossSite, jsonError } from "@/lib/server/session";

/** POST /api/auth/logout: removes the session cookie. */
export async function POST(req: NextRequest) {
  if (isCrossSite(req)) return jsonError("Cross-site request rejected", 403);
  const out = NextResponse.json({ success: true, message: "Signed out", data: null });
  clearSessionCookie(out);
  return out;
}
