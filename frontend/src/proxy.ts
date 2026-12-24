import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "nexus_session";

/**
 * Optimistic check only (cookie present): pages without a session go to /login. The BFF
 * route handler and the load balancer verify the session itself on every request.
 */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const signedIn = Boolean(req.cookies.get(SESSION_COOKIE)?.value);
  if (pathname === "/login") {
    return signedIn ? NextResponse.redirect(new URL("/dashboard", req.url)) : NextResponse.next();
  }
  if (!signedIn) {
    const url = new URL("/login", req.url);
    if (pathname !== "/" && pathname !== "/dashboard") url.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // Pages only: API routes answer 401 themselves; static assets are public
  matcher: ["/((?!api/|_next/|favicon\\.ico|.*\\.(?:svg|png|jpg|ico|webp|txt)$).*)"],
};
