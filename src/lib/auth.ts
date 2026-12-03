import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { authConfig } from "@/lib/auth.config";
import { prisma } from "@/lib/prisma";
import { getRequestIp, writeAuditLog } from "@/lib/audit";

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const IP_RATE_LIMIT_MAX = 20;
const IP_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

/**
 * A real bcrypt hash (cost 12) of a random secret nobody knows. Unknown, disabled and locked
 * accounts are compared against it so every failed login takes the same time and the response
 * time does not reveal which usernames exist.
 */
const DUMMY_PASSWORD_HASH = "$2b$12$LQ6Nr1xxb8bvg105VJR6VuI9Dv1uzeZdPLdEifPaKjlUa/tGWqTb2";

export class RateLimitedError extends CredentialsSignin {
  code = "RATE_LIMITED";
}

const loginSchema = z.object({
  identifier: z.string().trim().min(1),
  password: z.string().min(1),
});

export interface AuthorizeDeps {
  db: Pick<typeof prisma, "user">;
  comparePassword: (password: string, hash: string) => Promise<boolean>;
  audit: typeof writeAuditLog;
  getIp?: () => Promise<string | null>;
  now?: () => Date;
  /**
   * Counts failed logins from an IP since a cutoff. Backed by the audit log in PostgreSQL so the
   * limit holds across serverless instances (an in-memory counter does not).
   */
  countRecentIpFailures?: (ip: string, since: Date) => Promise<number>;
}

/** Audit actions that count as a failed login attempt for IP rate limiting. */
export const IP_FAILURE_ACTIONS = ["LOGIN_FAILED", "LOGIN_LOCKED", "LOGIN_BLOCKED_LOCKED"] as const;

export async function countRecentIpFailuresFromAudit(ip: string, since: Date): Promise<number> {
  return prisma.auditLog.count({
    where: {
      ip,
      action: { in: [...IP_FAILURE_ACTIONS] },
      createdAt: { gte: since },
    },
  });
}

export async function authorizeCredentials(
  rawCredentials: unknown,
  deps: AuthorizeDeps = {
    db: prisma,
    comparePassword: (pw, hash) => bcrypt.compare(pw, hash),
    audit: writeAuditLog,
    getIp: getRequestIp,
    countRecentIpFailures: countRecentIpFailuresFromAudit,
  }
) {
  const parsed = loginSchema.safeParse(rawCredentials);
  if (!parsed.success) return null;

  const { identifier, password } = parsed.data;
  const normalized = identifier.toLowerCase();
  const now = deps.now ? deps.now() : new Date();
  const ip = await (deps.getIp ? deps.getIp() : getRequestIp());

  const countFailures = deps.countRecentIpFailures ?? countRecentIpFailuresFromAudit;
  if (
    ip &&
    (await countFailures(ip, new Date(now.getTime() - IP_RATE_LIMIT_WINDOW_MS))) >= IP_RATE_LIMIT_MAX
  ) {
    await deps.audit({
      userId: null,
      action: "LOGIN_RATE_LIMITED",
      entity: "User",
      after: { identifier: normalized },
      ip,
    });
    throw new RateLimitedError();
  }

  const user = await deps.db.user.findFirst({
    where: {
      OR: [{ email: normalized }, { username: normalized }],
    },
  });

  if (!user) {
    await deps.comparePassword(password, DUMMY_PASSWORD_HASH);
    await deps.audit({
      userId: null,
      action: "LOGIN_FAILED",
      entity: "User",
      after: { identifier: normalized, reason: "user_not_found" },
      ip,
    });
    return null;
  }

  if (!user.isActive || user.deletedAt !== null) {
    await deps.comparePassword(password, DUMMY_PASSWORD_HASH);
    await deps.audit({
      userId: user.id,
      action: "LOGIN_FAILED",
      entity: "User",
      entityId: user.id,
      after: {
        reason: user.deletedAt ? "account_deleted" : "account_disabled",
      },
      ip,
    });
    return null;
  }

  // Enforce active temporary lockout. Return the same generic failure as a wrong password so the
  // response does not reveal which identifiers belong to real accounts.
  if (user.lockedUntil && user.lockedUntil > now) {
    await deps.comparePassword(password, DUMMY_PASSWORD_HASH);
    await deps.audit({
      userId: user.id,
      action: "LOGIN_BLOCKED_LOCKED",
      entity: "User",
      entityId: user.id,
      after: { lockedUntil: user.lockedUntil.toISOString() },
      ip,
    });
    return null;
  }

  const lockoutExpired = Boolean(user.lockedUntil && user.lockedUntil <= now);

  const isValid = await deps.comparePassword(password, user.passwordHash);
  if (!isValid) {
    // The count is incremented in the database, so wrong passwords sent at the same moment cannot
    // overwrite each other and slip past the limit. An expired lockout starts a fresh count (C2).
    const counted = await deps.db.user.update({
      where: { id: user.id },
      data: lockoutExpired
        ? { failedLoginAttempts: 1, lockedUntil: null }
        : { failedLoginAttempts: { increment: 1 } },
      select: { failedLoginAttempts: true },
    });
    const attempts = counted.failedLoginAttempts;
    const lockedUntil =
      attempts >= MAX_FAILED_ATTEMPTS
        ? new Date(now.getTime() + LOCKOUT_MINUTES * 60 * 1000)
        : null;

    if (lockedUntil) {
      await deps.db.user.update({
        where: { id: user.id },
        data: { lockedUntil },
      });
    }

    await deps.audit({
      userId: user.id,
      action: lockedUntil ? "LOGIN_LOCKED" : "LOGIN_FAILED",
      entity: "User",
      entityId: user.id,
      after: {
        failedLoginAttempts: attempts,
        lockedUntil: lockedUntil ? lockedUntil.toISOString() : null,
      },
      ip,
    });

    return null;
  }

  // Successful login: reset failed attempts and record timestamp
  await deps.db.user.update({
    where: { id: user.id },
    data: {
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLogin: now,
    },
  });

  await deps.audit({
    userId: user.id,
    action: "LOGIN_SUCCESS",
    entity: "User",
    entityId: user.id,
    ip,
  });

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    mustChangePassword: user.mustChangePassword,
    username: user.username,
    sessionVersion: user.sessionVersion,
  };
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      name: "Credentials",
      credentials: {
        identifier: { label: "Email or Username", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(rawCredentials) {
        return authorizeCredentials(rawCredentials);
      },
    }),
  ],
});
