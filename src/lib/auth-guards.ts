import { redirect } from "next/navigation";
import type { Role } from "@prisma/client";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isUserFacingError } from "@/lib/errors";
import {
  AuthorizationError,
  assertPermission,
  hasPermission,
  type Permission,
} from "@/lib/permissions";

async function loadVerifiedUser(sessionUserId: string) {
  return prisma.user.findUnique({
    where: { id: sessionUserId },
    select: {
      id: true,
      name: true,
      email: true,
      username: true,
      role: true,
      isActive: true,
      deletedAt: true,
      mustChangePassword: true,
      sessionVersion: true,
    },
  });
}

/** False when the session was revoked (password reset or changed, disabled, deleted, role changed). */
function sessionStillValid(
  session: { user: { sessionVersion?: number } },
  dbUser: { sessionVersion?: number | null }
): boolean {
  return (session.user.sessionVersion ?? 0) === (dbUser.sessionVersion ?? 0);
}

/**
 * For Server Components / Pages: verifies live DB status (C1 fix),
 * redirects unauthenticated or disabled/deleted users to /login,
 * and overlays live role/mustChangePassword from DB.
 */
export async function requireSession(options?: { allowMustChangePassword?: boolean }) {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login");
  }

  const dbUser = await loadVerifiedUser(session.user.id);
  if (!dbUser || !dbUser.isActive || dbUser.deletedAt !== null) {
    redirect("/login?error=disabled");
  }

  if (!sessionStillValid(session, dbUser)) {
    redirect("/login?error=signed-out");
  }

  if (dbUser.mustChangePassword && !options?.allowMustChangePassword) {
    redirect("/change-password");
  }

  return {
    ...session,
    user: {
      ...session.user,
      id: dbUser.id,
      name: dbUser.name,
      email: dbUser.email,
      username: dbUser.username,
      role: dbUser.role,
      mustChangePassword: dbUser.mustChangePassword,
    },
  };
}

/**
 * For Server Components / Pages: enforces a permission on the server and
 * redirects unauthorized roles back to /dashboard with an access warning.
 */
export async function requirePagePermission(permission: Permission) {
  const session = await requireSession();
  if (!hasPermission(session.user.role, permission)) {
    redirect("/dashboard?error=forbidden");
  }
  return session;
}

/**
 * For Server Components / Pages: enforces allowed roles on the server.
 */
export async function requirePageRole(allowedRoles: Role[]) {
  const session = await requireSession();
  if (!allowedRoles.includes(session.user.role)) {
    redirect("/dashboard?error=forbidden");
  }
  return session;
}

/**
 * For Server Actions & Route Handlers: verifies live DB active state,
 * password-change state, and role permission (C1 fix), throwing
 * AuthorizationError if unauthenticated, disabled, or unauthorized.
 */
export async function requirePermission(permission: Permission) {
  const session = await verifiedActionSession();
  assertPermission(session.user.role, permission);
  return session;
}

/** Like requirePermission, but any one of the permissions is enough (e.g. full or limited export). */
export async function requireAnyPermission(permissions: Permission[]) {
  const session = await verifiedActionSession();
  if (!permissions.some((p) => hasPermission(session.user.role, p))) {
    assertPermission(session.user.role, permissions[0]!);
  }
  return session;
}

/** Live checks shared by actions and route handlers: signed in, active, session not revoked. */
async function verifiedActionSession() {
  const session = await auth();
  if (!session?.user?.id) {
    throw new AuthorizationError("Authentication required");
  }

  const dbUser = await loadVerifiedUser(session.user.id);
  if (!dbUser || !dbUser.isActive || dbUser.deletedAt !== null) {
    throw new AuthorizationError("Account is disabled or inactive");
  }

  if (!sessionStillValid(session, dbUser)) {
    throw new AuthorizationError("Your session was signed out. Please sign in again.");
  }

  if (dbUser.mustChangePassword) {
    throw new AuthorizationError("Password change required before performing actions");
  }

  return {
    ...session,
    user: {
      ...session.user,
      id: dbUser.id,
      name: dbUser.name,
      email: dbUser.email,
      username: dbUser.username,
      role: dbUser.role,
      mustChangePassword: dbUser.mustChangePassword,
    },
  };
}

export interface ActionErrorResponse {
  ok: false;
  error: string;
  code?: "FORBIDDEN";
}

/**
 * Converts AuthorizationError and unexpected errors into safe, user-facing action responses
 * so client components can display clear messages instead of hitting Next.js 500 error masks.
 */
export function handleActionError(error: unknown, fallbackMessage: string): ActionErrorResponse {
  if (error instanceof AuthorizationError) {
    return {
      ok: false,
      error: error.message,
      code: "FORBIDDEN",
    };
  }
  if (isUserFacingError(error)) {
    return { ok: false, error: error.message };
  }
  console.error(fallbackMessage, error);
  return {
    ok: false,
    error: fallbackMessage,
  };
}
