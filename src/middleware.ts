import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig } from "@/lib/auth.config";
import { homePathFor } from "@/lib/permissions";

const { auth } = NextAuth(authConfig);

// /api/sync/run checks its own CRON_SECRET bearer token or Admin session.
// /api/public/* is the public Stock Lookup (quantities only, no prices).
const PUBLIC_PATHS = ["/login", "/api/auth", "/api/sync/run", "/api/public"];

export default auth((req) => {
  const { pathname, searchParams } = req.nextUrl;

  // Public registration is permanently disabled
  if (pathname.startsWith("/register") || pathname.startsWith("/signup")) {
    return NextResponse.redirect(new URL("/login", req.nextUrl.origin));
  }

  // "/" is the public Stock Lookup landing page, for everyone (signed in or not).
  // Stock Lookup moved to the public home page: old links land there, signed in or not.
  if (pathname === "/stock-lookup") return NextResponse.redirect(new URL("/", req.nextUrl.origin));

  const isPublic = pathname === "/" || PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
  const user = req.auth?.user;

  // Unauthenticated or idle-expired users may only access the public paths above
  if (!user?.id) {
    if (isPublic) return NextResponse.next();
    return NextResponse.redirect(new URL("/login", req.nextUrl.origin));
  }

  // Allow disabled / revoked-session redirects to reach /login so the stale JWT cookie can be cleared
  const loginError = searchParams.get("error");
  if (pathname === "/login" && (loginError === "disabled" || loginError === "signed-out")) {
    return NextResponse.next();
  }

  // Signed-in users opening /login go straight to their home page (the dashboard)
  if (pathname === "/login") {
    return NextResponse.redirect(new URL(homePathFor(user.role), req.nextUrl.origin));
  }

  // Note: live DB active status, mustChangePassword, and live DB role permissions
  // are enforced on every page and server action via requireSession / requirePagePermission / requirePermission.
  return NextResponse.next();
});

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
