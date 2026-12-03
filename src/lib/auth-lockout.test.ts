import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => {
  class CredentialsSignin extends Error {
    code?: string;
  }
  return {
    default: () => ({
      handlers: {},
      auth: vi.fn(),
      signIn: vi.fn(),
      signOut: vi.fn(),
    }),
    CredentialsSignin,
  };
});

vi.mock("next-auth/providers/credentials", () => ({
  default: vi.fn((cfg) => cfg),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {},
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

import { IP_FAILURE_ACTIONS, RateLimitedError, authorizeCredentials } from "./auth";

function makeDbUser(overrides: Partial<{
  id: string;
  name: string;
  email: string;
  username: string | null;
  passwordHash: string;
  role: "ADMIN" | "MANAGER" | "SHAREHOLDER";
  isActive: boolean;
  mustChangePassword: boolean;
  failedLoginAttempts: number;
  lockedUntil: Date | null;
  deletedAt: Date | null;
}> = {}) {
  return {
    id: "user-1",
    name: "Test User",
    email: "user@spcdealer.local",
    username: "testuser",
    passwordHash: "$2b$12$hash",
    role: "MANAGER" as const,
    isActive: true,
    mustChangePassword: false,
    failedLoginAttempts: 0,
    lockedUntil: null,
    deletedAt: null,
    ...overrides,
  };
}

describe("Auth credentials & lockout lifecycle (C2, M5, A6)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("audits unknown users and disabled/deleted accounts", async () => {
    const audit = vi.fn(async () => {});
    const db = {
      user: {
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn(),
      },
    };

    const compareUnknown = vi.fn(async () => false);
    const resUnknown = await authorizeCredentials(
      { identifier: "ghost@spcdealer.local", password: "Secret123" },
      { db: db as never, comparePassword: compareUnknown, audit }
    );
    expect(resUnknown).toBeNull();
    // A dummy bcrypt compare still runs, so unknown accounts take as long as real ones
    expect(compareUnknown).toHaveBeenCalledTimes(1);
    expect(compareUnknown.mock.calls[0]).toEqual(["Secret123", expect.stringMatching(/^\$2b\$12\$/)]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "LOGIN_FAILED",
        after: { identifier: "ghost@spcdealer.local", reason: "user_not_found" },
      })
    );

    audit.mockClear();
    db.user.findFirst.mockResolvedValue(makeDbUser({ isActive: false }));
    const resDisabled = await authorizeCredentials(
      { identifier: "user@spcdealer.local", password: "Secret123" },
      { db: db as never, comparePassword: vi.fn(), audit }
    );
    expect(resDisabled).toBeNull();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-1",
        action: "LOGIN_FAILED",
        after: { reason: "account_disabled" },
      })
    );
  });

  it("locks account on 5th failed attempt and blocks attempts during active lock without revealing the lock", async () => {
    const now = new Date("2026-12-01T12:00:00.000Z");
    const audit = vi.fn(async () => {});
    const db = {
      user: {
        findFirst: vi.fn().mockResolvedValue(makeDbUser({ failedLoginAttempts: 4 })),
        // The database increments the counter and returns the new value
        update: vi.fn(async () => ({ failedLoginAttempts: 5 })),
      },
    };

    // Same generic null result as any wrong password, so lock state does not reveal real accounts
    await expect(
      authorizeCredentials(
        { identifier: "user@spcdealer.local", password: "WrongPassword" },
        { db: db as never, comparePassword: async () => false, audit, now: () => now }
      )
    ).resolves.toBeNull();

    expect(db.user.update).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ data: { failedLoginAttempts: { increment: 1 } } })
    );
    expect(db.user.update).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ data: { lockedUntil: new Date(now.getTime() + 15 * 60 * 1000) } })
    );
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "LOGIN_LOCKED" }));

    // Active lockout blocks without checking the real password (only the dummy hash)
    audit.mockClear();
    const compareSpy = vi.fn(async () => false);
    db.user.findFirst.mockResolvedValue(
      makeDbUser({
        failedLoginAttempts: 5,
        lockedUntil: new Date(now.getTime() + 5 * 60 * 1000),
      })
    );

    await expect(
      authorizeCredentials(
        { identifier: "user@spcdealer.local", password: "CorrectPassword" },
        { db: db as never, comparePassword: compareSpy, audit, now: () => now }
      )
    ).resolves.toBeNull();
    expect(compareSpy).toHaveBeenCalledTimes(1);
    expect(compareSpy).not.toHaveBeenCalledWith("CorrectPassword", "$2b$12$hash");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "LOGIN_BLOCKED_LOCKED" }));
  });

  it("resets failedLoginAttempts after lockout expires instead of re-locking on 1st wrong try (C2)", async () => {
    const now = new Date("2026-12-01T12:30:00.000Z");
    const expiredLock = new Date("2026-12-01T12:15:00.000Z");
    const audit = vi.fn(async () => {});
    const db = {
      user: {
        findFirst: vi.fn().mockResolvedValue(
          makeDbUser({ failedLoginAttempts: 5, lockedUntil: expiredLock })
        ),
        update: vi.fn(async () => ({ failedLoginAttempts: 1 })),
      },
    };

    // Wrong password after lock expiry should reset to attempt 1 (not 6) and return null without locking
    const res = await authorizeCredentials(
      { identifier: "user@spcdealer.local", password: "Wrong" },
      { db: db as never, comparePassword: async () => false, audit, now: () => now }
    );
    expect(res).toBeNull();
    expect(db.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          failedLoginAttempts: 1,
          lockedUntil: null,
        },
      })
    );
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "LOGIN_FAILED" }));

    // Valid login after expired lock succeeds and clears attempts
    audit.mockClear();
    db.user.update.mockClear();
    const okUser = await authorizeCredentials(
      { identifier: "user@spcdealer.local", password: "Right" },
      { db: db as never, comparePassword: async () => true, audit, now: () => now }
    );
    expect(okUser).toMatchObject({ id: "user-1", role: "MANAGER" });
    expect(db.user.update).toHaveBeenCalledTimes(1);
    expect(db.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          failedLoginAttempts: 0,
          lockedUntil: null,
          lastLogin: now,
        },
      })
    );
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "LOGIN_SUCCESS" }));
  });

  it("rate-limits repeated failed logins from the same IP even for unknown emails, using persisted audit rows (A6)", async () => {
    const now = new Date("2026-12-02T10:00:00.000Z");
    // Simulates the audit_logs table: the limiter counts persisted failure rows, not process memory
    const auditRows: Array<{ action: string; ip?: string | null }> = [];
    const audit = vi.fn(async (params: { action: string; ip?: string | null }) => {
      auditRows.push({ action: params.action, ip: params.ip });
    });
    const countRecentIpFailures = vi.fn(async (ip: string) =>
      auditRows.filter(
        (r) => r.ip === ip && (IP_FAILURE_ACTIONS as readonly string[]).includes(r.action)
      ).length
    );
    const db = {
      user: {
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn(),
      },
    };
    const deps = {
      db: db as never,
      comparePassword: vi.fn(),
      audit,
      getIp: async () => "203.0.113.42",
      now: () => now,
      countRecentIpFailures,
    };

    for (let i = 0; i < 20; i++) {
      await expect(
        authorizeCredentials({ identifier: `unknown-${i}@example.com`, password: "bad" }, deps)
      ).resolves.toBeNull();
    }

    audit.mockClear();
    await expect(
      authorizeCredentials({ identifier: "unknown-21@example.com", password: "bad" }, deps)
    ).rejects.toThrow(RateLimitedError);
    expect(countRecentIpFailures).toHaveBeenLastCalledWith(
      "203.0.113.42",
      new Date(now.getTime() - 15 * 60 * 1000)
    );
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "LOGIN_RATE_LIMITED",
        ip: "203.0.113.42",
      })
    );
  });
});
