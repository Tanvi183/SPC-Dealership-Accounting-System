import { describe, expect, it, vi } from "vitest";
import type { EntryStatus } from "@prisma/client";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { deleteStockIn } from "./engine";
import { EntryWorkflowError } from "@/lib/errors";

function fakeDb(status: EntryStatus, locked = false) {
  const state = { rows: new Map([["s1", { id: "s1", status, documentNo: "GRN-2026-000001", entryDate: new Date("2026-12-05T00:00:00Z"), items: [] }]]), audits: [] as Array<{ action: string }> };
  const tx = {
    $executeRaw: vi.fn(async () => 1),
    setting: { findUnique: vi.fn(async () => ({ timezone: "Asia/Dhaka" })) },
    periodLock: { findUnique: vi.fn(async () => (locked ? { isLocked: true } : null)) },
    stockIn: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => state.rows.get(where.id) ?? null),
      deleteMany: vi.fn(async ({ where }: { where: { id: string; status: EntryStatus } }) => {
        const r = state.rows.get(where.id);
        if (!r || r.status !== where.status) return { count: 0 };
        state.rows.delete(where.id);
        return { count: 1 };
      }),
    },
    expense: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    entryChangeRequest: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    auditLog: { create: vi.fn(async ({ data }: { data: { action: string } }) => void state.audits.push(data)) },
  };
  const db = { $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) } as never;
  return { db, state };
}

const admin = { id: "a", role: "ADMIN" as const };

describe("deleteStockIn", () => {
  it("lets the Admin delete a cancelled, rejected or pending entry and logs it", async () => {
    for (const status of ["CANCELLED", "REJECTED", "PENDING"] as const) {
      const { db, state } = fakeDb(status);
      await deleteStockIn(admin, "s1", db);
      expect(state.rows.size).toBe(0);
      expect(state.audits[0]?.action).toBe("ENTRY_DELETED");
    }
  });

  it("refuses approved entries (cancel first)", async () => {
    const { db, state } = fakeDb("APPROVED");
    await expect(deleteStockIn(admin, "s1", db)).rejects.toThrow(/Cancel it first/);
    expect(state.rows.size).toBe(1);
  });

  it("is Admin only", async () => {
    const { db } = fakeDb("CANCELLED");
    for (const role of ["MANAGER", "SHAREHOLDER"] as const) {
      await expect(deleteStockIn({ id: "m", role }, "s1", db)).rejects.toBeInstanceOf(EntryWorkflowError);
    }
  });

  it("respects a closed month", async () => {
    const { db, state } = fakeDb("CANCELLED", true);
    await expect(deleteStockIn(admin, "s1", db)).rejects.toThrow();
    expect(state.rows.size).toBe(1);
  });
});
