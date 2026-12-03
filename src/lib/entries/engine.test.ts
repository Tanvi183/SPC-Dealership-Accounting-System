import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EntryStatus } from "@prisma/client";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import {
  approveEntries,
  approveEntry,
  cancelEntry,
  createEntry,
  rejectEntry,
  resubmitEntry,
} from "./engine";
import { registerEntryHandler, resetEntryHandlersForTests } from "./registry";
import type { EntryActor, EntryHandler, EntryTransition } from "./types";
import { lockPeriod, reopenPeriod } from "@/lib/period-lock";
import { AuthorizationError } from "@/lib/permissions";
import { EntryWorkflowError, InsufficientStockError, PeriodLockedError } from "@/lib/errors";

// ---------------------------------------------------------------------------
// In-memory fake database. $transaction snapshots state and restores it if the callback throws,
// so tests can verify the all-or-nothing behaviour of each workflow step.
// ---------------------------------------------------------------------------

interface FakeEntry {
  id: string;
  status: EntryStatus;
  entryDate: Date;
  createdById: string;
  amount: number;
  approvedById?: string | null;
  rejectReason?: string | null;
  cancelReason?: string | null;
}

interface State {
  entries: Map<string, FakeEntry>;
  periodLocks: Map<string, { isLocked: boolean; lockedAt: Date; reopenReason?: string | null }>;
  audits: Array<{ action: string; entity: string; entityId: string | null; after: unknown; before?: unknown }>;
  syncJobs: Array<{ entity: string; entityId: string; action: string; tab: string }>;
  advisoryLocks: string[];
  effects: string[];
}

function cloneState(s: State): State {
  return {
    entries: new Map([...s.entries].map(([k, v]) => [k, { ...v }])),
    periodLocks: new Map([...s.periodLocks].map(([k, v]) => [k, { ...v }])),
    audits: [...s.audits],
    syncJobs: [...s.syncJobs],
    advisoryLocks: [...s.advisoryLocks],
    effects: [...s.effects],
  };
}

let state: State;
let seq = 0;

function makeTx() {
  return {
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      state.advisoryLocks.push(`${strings.join("?").includes("_shared") ? "shared" : "exclusive"}:${String(values[0])}`);
      return 1;
    }),
    setting: { findUnique: vi.fn(async () => ({ timezone: "Asia/Dhaka" })) },
    periodLock: {
      findUnique: vi.fn(async ({ where }: { where: { month: string } }) => {
        const l = state.periodLocks.get(where.month);
        return l ? { month: where.month, ...l } : null;
      }),
      upsert: vi.fn(async ({ where, create }: { where: { month: string }; create: { lockedAt: Date } }) => {
        state.periodLocks.set(where.month, { isLocked: true, lockedAt: create.lockedAt });
      }),
      update: vi.fn(async ({ where, data }: { where: { month: string }; data: { isLocked: boolean; reopenReason: string } }) => {
        const l = state.periodLocks.get(where.month)!;
        state.periodLocks.set(where.month, { ...l, isLocked: data.isLocked, reopenReason: data.reopenReason });
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }: { data: State["audits"][number] }) => {
        state.audits.push(data);
      }),
    },
    syncJob: {
      upsert: vi.fn(async ({ create }: { create: State["syncJobs"][number] }) => {
        if (!state.syncJobs.some((j) => j.entity === create.entity && j.entityId === create.entityId && j.action === create.action)) {
          state.syncJobs.push(create);
        }
      }),
    },
  };
}

const transactionSpy = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
    const snapshot = cloneState(state);
    try {
      return await fn(makeTx());
    } catch (error) {
      state = snapshot; // rollback
      throw error;
    }
  });
const db = { $transaction: transactionSpy } as never;

// A minimal "expense-like" module plugged into the engine.
let failNextApproval: Error | null = null;
let raceOnNextClaim = false;

const handler: EntryHandler = {
  type: "EXPENSE",
  entity: "Expense",
  syncTab: "Expenses",
  async load(_tx, id) {
    const e = state.entries.get(id);
    return e ? { id: e.id, status: e.status, entryDate: e.entryDate, createdById: e.createdById } : null;
  },
  async transition(_tx, id, from, to: EntryTransition) {
    if (raceOnNextClaim) {
      raceOnNextClaim = false;
      return 0; // another admin changed the row between load and claim
    }
    const e = state.entries.get(id);
    if (!e || !from.includes(e.status)) return 0;
    Object.assign(e, Object.fromEntries(Object.entries(to).filter(([, v]) => v !== undefined)));
    return 1;
  },
  async onApprove(_ctx, entry) {
    if (failNextApproval) {
      const err = failNextApproval;
      failNextApproval = null;
      throw err;
    }
    state.effects.push(`approve:${entry.id}`);
    return { posted: true };
  },
  async onCancel(_ctx, entry) {
    state.effects.push(`reverse:${entry.id}`);
    return { reversed: true };
  },
  async countPendingInRange(_tx, start, end) {
    return [...state.entries.values()].filter(
      (e) => e.status === "PENDING" && e.entryDate >= start && e.entryDate < end
    ).length;
  },
};

const admin: EntryActor = { id: "adm-1", role: "ADMIN" };
const manager: EntryActor = { id: "mgr-1", role: "MANAGER" };
const manager2: EntryActor = { id: "mgr-2", role: "MANAGER" };
const shareholder: EntryActor = { id: "sh-1", role: "SHAREHOLDER" };

// 02:00 on 1 March 2026 in Dhaka = 20:00 on 28 Feb UTC: belongs to March.
const MARCH_1_EARLY = new Date("2026-02-28T20:00:00.000Z");
const FEB_15 = new Date("2026-02-15T06:00:00.000Z");

function createFor(actor: EntryActor, entryDate = FEB_15) {
  return createEntry(
    actor,
    "EXPENSE",
    {
      entryDate,
      create: async () => {
        const id = `exp-${++seq}`;
        state.entries.set(id, { id, status: "PENDING", entryDate, createdById: actor.id, amount: 500 });
        return id;
      },
    },
    db
  );
}

const actions = (prefix = "ENTRY_") => state.audits.map((a) => a.action).filter((a) => a.startsWith(prefix));

beforeEach(() => {
  state = {
    entries: new Map(),
    periodLocks: new Map(),
    audits: [],
    syncJobs: [],
    advisoryLocks: [],
    effects: [],
  };
  failNextApproval = null;
  raceOnNextClaim = false;
  resetEntryHandlersForTests();
  registerEntryHandler(handler);
});

describe("Entry approval engine (System Design Section 3)", () => {
  it("saves Manager entries as PENDING with no side effects", async () => {
    const res = await createFor(manager);
    expect(res.status).toBe("PENDING");
    expect(state.entries.get(res.id)!.status).toBe("PENDING");
    expect(state.effects).toEqual([]);
    expect(state.syncJobs).toEqual([]);
    expect(actions()).toEqual(["ENTRY_CREATED"]);
  });

  it("auto-approves Admin entries through the same approval path in one transaction", async () => {
    const res = await createFor(admin);
    expect(res.status).toBe("APPROVED");
    expect(state.entries.get(res.id)).toMatchObject({ status: "APPROVED", approvedById: "adm-1" });
    expect(state.effects).toEqual([`approve:${res.id}`]);
    expect(actions()).toEqual(["ENTRY_CREATED", "ENTRY_APPROVED"]);
    expect(state.audits.at(-1)!.after).toMatchObject({ autoApproved: true, effects: { posted: true } });
    expect(state.syncJobs).toEqual([{ entity: "Expense", entityId: res.id, action: "APPROVED", tab: "Expenses" }]);
    expect(transactionSpy).toHaveBeenCalled();
  });

  it("blocks Shareholders from creating and Managers from approving, rejecting or cancelling", async () => {
    await expect(createFor(shareholder)).rejects.toThrow(AuthorizationError);
    const { id } = await createFor(manager);
    await expect(approveEntry(manager, "EXPENSE", id, {}, db)).rejects.toThrow(AuthorizationError);
    await expect(rejectEntry(manager, "EXPENSE", id, "No receipt", db)).rejects.toThrow(AuthorizationError);
    await expect(cancelEntry(manager, "EXPENSE", id, "Wrong", db)).rejects.toThrow(AuthorizationError);
    expect(state.entries.get(id)!.status).toBe("PENDING");
  });

  it("approves once; a second approval or a concurrent claim fails cleanly", async () => {
    const { id } = await createFor(manager);
    await approveEntry(admin, "EXPENSE", id, { note: "ok" }, db);
    expect(state.entries.get(id)!.status).toBe("APPROVED");
    await expect(approveEntry(admin, "EXPENSE", id, {}, db)).rejects.toThrow(/approved, not pending/);

    const second = await createFor(manager);
    raceOnNextClaim = true;
    await expect(approveEntry(admin, "EXPENSE", second.id, {}, db)).rejects.toThrow(/changed by someone else/);
    expect(state.entries.get(second.id)!.status).toBe("PENDING");
    expect(state.effects).toEqual([`approve:${id}`]); // side effects never ran for the lost race
  });

  it("rolls back the whole approval if a side effect fails (e.g. not enough stock)", async () => {
    const { id } = await createFor(manager);
    const auditsBefore = state.audits.length;
    failNextApproval = new InsufficientStockError([
      { variantId: "v1", label: "SPC-101", batch: "B1", bucket: "SELLABLE", available: "3", required: "5" },
    ]);
    await expect(approveEntry(admin, "EXPENSE", id, {}, db)).rejects.toThrow(/Not enough stock/);
    expect(state.entries.get(id)!.status).toBe("PENDING");
    expect(state.audits.length).toBe(auditsBefore);
    expect(state.syncJobs).toEqual([]);
  });

  it("lets the Admin edit before approving and logs the edit", async () => {
    const { id } = await createFor(manager);
    await approveEntry(
      admin,
      "EXPENSE",
      id,
      {
        edit: async (_ctx, entry) => {
          state.entries.get(entry.id)!.amount = 450;
          return { amount: { from: 500, to: 450 } };
        },
      },
      db
    );
    expect(state.entries.get(id)!.amount).toBe(450);
    expect(actions()).toEqual(["ENTRY_CREATED", "ENTRY_EDITED_BEFORE_APPROVAL", "ENTRY_APPROVED"]);
  });

  it("requires a rejection reason; only the creator can fix and resubmit", async () => {
    const { id } = await createFor(manager);
    await expect(rejectEntry(admin, "EXPENSE", id, "  ", db)).rejects.toThrow(EntryWorkflowError);
    await rejectEntry(admin, "EXPENSE", id, "Receipt missing", db);
    expect(state.entries.get(id)).toMatchObject({ status: "REJECTED", rejectReason: "Receipt missing" });

    const edit = async () => {
      state.entries.get(id)!.amount = 480;
      return { amount: 480 };
    };
    await expect(resubmitEntry(manager2, "EXPENSE", id, edit, db)).rejects.toThrow(/Only the person who created/);
    await resubmitEntry(manager, "EXPENSE", id, edit, db);
    expect(state.entries.get(id)).toMatchObject({ status: "PENDING", rejectReason: null, amount: 480 });
    expect(actions()).toEqual(["ENTRY_CREATED", "ENTRY_REJECTED", "ENTRY_RESUBMITTED"]);
  });

  it("cancels approved entries with a reason by reversing their effects, and syncs the cancellation", async () => {
    const { id } = await createFor(admin);
    await expect(cancelEntry(admin, "EXPENSE", id, "", db)).rejects.toThrow(/cancellation reason/);
    await cancelEntry(admin, "EXPENSE", id, "Duplicate entry", db);
    expect(state.entries.get(id)).toMatchObject({ status: "CANCELLED", cancelReason: "Duplicate entry" });
    expect(state.effects).toEqual([`approve:${id}`, `reverse:${id}`]);
    expect(state.syncJobs.map((j) => j.action)).toEqual(["APPROVED", "CANCELLED"]);
    await expect(cancelEntry(admin, "EXPENSE", id, "Again", db)).rejects.toThrow(/cancelled, not approved/);
  });

  it("refuses to cancel entry types that have no reversal", async () => {
    resetEntryHandlersForTests();
    registerEntryHandler({ ...handler, onCancel: undefined });
    const { id } = await createFor(admin);
    await expect(cancelEntry(admin, "EXPENSE", id, "Mistake", db)).rejects.toThrow(/cannot be cancelled/);
  });

  it("refuses entries dated after today in the business time zone", async () => {
    const tomorrow = new Date(Date.now() + 36 * 60 * 60 * 1000);
    await expect(createFor(manager, tomorrow)).rejects.toThrow(/cannot be in the future/);
    await expect(createFor(admin, tomorrow)).rejects.toThrow(/cannot be in the future/);
    await expect(createFor(manager, new Date())).resolves.toMatchObject({ status: "PENDING" });
  });

  it("reports per-entry results for batch approval", async () => {
    const a = await createFor(manager);
    const b = await createFor(manager);
    await rejectEntry(admin, "EXPENSE", b.id, "Wrong amount", db);
    const res = await approveEntries(admin, "EXPENSE", [a.id, b.id, a.id], {}, db);
    expect(res.approved).toEqual([a.id]);
    expect(res.failed).toEqual([{ id: b.id, error: expect.stringContaining("rejected, not pending") }]);
  });
});

describe("Period locking through the engine (System Design 4.10)", () => {
  const NOW = new Date("2026-04-10T06:00:00.000Z");

  it("blocks create, approve, reject and cancel for entries dated in a closed month", async () => {
    const pending = await createFor(manager, MARCH_1_EARLY);
    const approved = await createFor(admin, MARCH_1_EARLY);
    await rejectEntry(admin, "EXPENSE", pending.id, "Fix it", db); // so March can be closed
    await lockPeriod(admin, "2026-03", { now: NOW }, db);

    await expect(createFor(manager, MARCH_1_EARLY)).rejects.toThrow(PeriodLockedError);
    await expect(createFor(admin, MARCH_1_EARLY)).rejects.toThrow(/2026-03 is closed/);
    await expect(cancelEntry(admin, "EXPENSE", approved.id, "Late fix", db)).rejects.toThrow(PeriodLockedError);
    const edit = async () => undefined;
    await expect(resubmitEntry(manager, "EXPENSE", pending.id, edit, db)).rejects.toThrow(PeriodLockedError);

    // February is still open: the 02:00 Dhaka entry belongs to March, not to February (UTC).
    await expect(createFor(manager, FEB_15)).resolves.toMatchObject({ status: "PENDING" });
  });

  it("uses a shared advisory lock per month for writes and an exclusive one to close", async () => {
    await createFor(manager, FEB_15);
    expect(state.advisoryLocks).toContain("shared:period:2026-02");
    state.advisoryLocks = [];
    state.entries.clear();
    await lockPeriod(admin, "2026-02", { now: NOW }, db);
    expect(state.advisoryLocks).toEqual(["exclusive:period:2026-02"]);
  });

  it("refuses to close a month that has not ended or still has pending entries", async () => {
    await expect(lockPeriod(admin, "2026-04", { now: NOW }, db)).rejects.toThrow(/has not ended/);
    await createFor(manager, MARCH_1_EARLY);
    await expect(lockPeriod(admin, "2026-03", { now: NOW }, db)).rejects.toThrow(/1 expense/);
    expect(state.periodLocks.size).toBe(0);
  });

  it("lets only the Admin close and reopen (with a reason), and logs both", async () => {
    await expect(lockPeriod(manager, "2026-03", { now: NOW }, db)).rejects.toThrow(AuthorizationError);
    await lockPeriod(admin, "2026-03", { now: NOW }, db);
    await expect(lockPeriod(admin, "2026-03", { now: NOW }, db)).rejects.toThrow(/already closed/);

    await expect(reopenPeriod(admin, "2026-03", "x", {}, db)).rejects.toThrow(/reason/);
    await reopenPeriod(admin, "2026-03", "Supplier invoice arrived late", {}, db);
    expect(state.periodLocks.get("2026-03")!.isLocked).toBe(false);
    await expect(createFor(manager, MARCH_1_EARLY)).resolves.toMatchObject({ status: "PENDING" });

    expect(state.audits.map((a) => a.action).filter((a) => a.startsWith("PERIOD_"))).toEqual([
      "PERIOD_LOCKED",
      "PERIOD_REOPENED",
    ]);
  });
});
