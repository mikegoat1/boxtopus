import { NextResponse, type NextRequest } from "next/server";

/**
 * FAST PATH ONLY. If there is no session cookie at all, send the visitor to the login page with a real
 * 307 before anything renders. This is NOT the security boundary: a cookie can be expired, revoked or
 * forged. The page itself asks the API (lib/api.ts getSession) on every request, and the API is the authority.
 */
const SESSION_COOKIES = ["bt_session", "__Host-bt_session"]; // dev name, production (__Host- prefixed) name

export function proxy(request: NextRequest) {
  if (SESSION_COOKIES.some((name) => request.cookies.has(name))) return NextResponse.next();
  const login = new URL("/login", request.url);
  login.searchParams.set("next", request.nextUrl.pathname);
  return NextResponse.redirect(login);
}

export const config = { matcher: ["/admin/:path*", "/stores/:path*", "/billing/:path*"] };
