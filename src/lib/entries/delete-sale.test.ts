import { describe, expect, it, vi } from "vitest";
import type { EntryStatus } from "@prisma/client";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

const onCancel = vi.fn(async () => ({ reversedMovements: 1 }));
vi.mock("./registry", () => ({
  getEntryHandler: () => ({
    type: "SALE",
    entity: "Sale",
    load: async (tx: { sale: { findUnique: (a: unknown) => Promise<unknown> } }, id: string) => tx.sale.findUnique({ where: { id } }),
    transition: async (tx: { sale: { updateMany: (a: unknown) => Promise<{ count: number }> } }, id: string, from: EntryStatus[], to: { status: EntryStatus }) =>
      (await tx.sale.updateMany({ where: { id, status: { in: from } }, data: to })).count,
    onCancel,
  }),
}));

import { deleteSale } from "./engine";
import { EntryWorkflowError } from "@/lib/errors";

function fakeDb(status: EntryStatus, opts: { returns?: number; payments?: number } = {}) {
  const row = { id: "s1", status, invoiceNo: "STX-2026-000007", entryDate: new Date("2026-12-05T00:00:00Z"), items: [] };
  const state = { rows: new Map([["s1", row]]), audits: [] as Array<{ action: string }>, unlinked: 0 };
  const tx = {
    $executeRaw: vi.fn(async () => 1),
    setting: { findUnique: vi.fn(async () => ({ timezone: "Asia/Dhaka" })) },
    periodLock: { findUnique: vi.fn(async () => null) },
    sale: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => state.rows.get(where.id) ?? null),
      updateMany: vi.fn(async ({ where, data }: { where: { id: string; status: { in: EntryStatus[] } }; data: { status: EntryStatus } }) => {
        const r = state.rows.get(where.id);
        if (!r || !where.status.in.includes(r.status)) return { count: 0 };
        r.status = data.status;
        return { count: 1 };
      }),
      deleteMany: vi.fn(async ({ where }: { where: { id: string; status: EntryStatus } }) => {
        const r = state.rows.get(where.id);
        if (!r || r.status !== where.status) return { count: 0 };
        state.rows.delete(where.id);
        return { count: 1 };
      }),
    },
    saleReturn: { count: vi.fn(async () => opts.returns ?? 0) },
    payment: {
      count: vi.fn(async () => opts.payments ?? 0),
      updateMany: vi.fn(async () => void state.unlinked++),
    },
    entryChangeRequest: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    auditLog: { create: vi.fn(async ({ data }: { data: { action: string } }) => void state.audits.push(data)) },
  };
  const db = { $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) } as never;
  return { db, state };
}

const admin = { id: "a", role: "ADMIN" as const };

describe("deleteSale", () => {
  it("deletes a pending, rejected or cancelled invoice without reversing anything", async () => {
    for (const status of ["PENDING", "REJECTED", "CANCELLED"] as const) {
      onCancel.mockClear();
      const { db, state } = fakeDb(status);
      await deleteSale(admin, "s1", db);
      expect(state.rows.size).toBe(0);
      expect(state.audits.map((a) => a.action)).toEqual(["ENTRY_DELETED"]);
      expect(onCancel).not.toHaveBeenCalled();
    }
  });

  it("reverses an approved invoice's stock before deleting it", async () => {
    onCancel.mockClear();
    const { db, state } = fakeDb("APPROVED");
    await deleteSale(admin, "s1", db);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(state.rows.size).toBe(0);
  });

  it("refuses when returns or live payments point at the invoice", async () => {
    await expect(deleteSale(admin, "s1", fakeDb("APPROVED", { returns: 1 }).db)).rejects.toThrow(/return/);
    const p = fakeDb("APPROVED", { payments: 2 });
    await expect(deleteSale(admin, "s1", p.db)).rejects.toThrow(/2 payments/);
    expect(p.state.rows.size).toBe(1);
  });

  it("is Admin only", async () => {
    await expect(deleteSale({ id: "m", role: "MANAGER" as never }, "s1", fakeDb("PENDING").db)).rejects.toBeInstanceOf(EntryWorkflowError);
  });
});
