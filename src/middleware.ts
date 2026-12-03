import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig } from "@/lib/auth.config";
import { homePathFor } from "@/lib/permissions";

const { auth } = NextAuth(authConfig);

// /api/sync/run checks its own CRON_SECRET bearer token or Admin session.
const PUBLIC_PATHS = ["/login", "/api/auth", "/api/sync/run"];

export default auth((req) => {
  const { pathname, searchParams } = req.nextUrl;

  // Public registration is permanently disabled
  if (pathname.startsWith("/register") || pathname.startsWith("/signup")) {
    return NextResponse.redirect(new URL("/login", req.nextUrl.origin));
  }

  const isPublic = PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
  const user = req.auth?.user;

  // Unauthenticated or idle-expired users may only access /login and /api/auth/*
  if (!user?.id) {
    if (isPublic) return NextResponse.next();
    return NextResponse.redirect(new URL("/login", req.nextUrl.origin));
  }

  // Allow disabled / revoked-session redirects to reach /login so the stale JWT cookie can be cleared
  const loginError = searchParams.get("error");
  if (pathname === "/login" && (loginError === "disabled" || loginError === "signed-out")) {
    return NextResponse.next();
  }

  // Authenticated users landing on / or /login go straight to their home page
  if (pathname === "/login" || pathname === "/") {
    return NextResponse.redirect(new URL(homePathFor(user.role), req.nextUrl.origin));
  }

  // Note: live DB active status, mustChangePassword, and live DB role permissions
  // are enforced on every page and server action via requireSession / requirePagePermission / requirePermission.
  return NextResponse.next();
});

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
