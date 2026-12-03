import type { Prisma } from "@prisma/client";
import { assertPermission } from "@/lib/permissions";
import { businessMonthRange, isValidMonthKey, toBusinessMonthKey } from "@/lib/business-time";
import { EntryWorkflowError, PeriodLockedError } from "@/lib/errors";
import { countPendingEntriesInRange } from "@/lib/entries/registry";
import { getBusinessTimeZone } from "@/lib/settings";
import type { EntryActor, Tx } from "@/lib/entries/types";
import { prisma } from "@/lib/prisma";

/**
 * Month closing (System Design 4.10).
 *
 * Concurrency: every write that depends on a month being open takes a *shared* Postgres advisory
 * lock on that month for the rest of its transaction; closing or reopening the month takes the
 * *exclusive* lock. So a month can never be closed while an approval dated in it is mid-flight,
 * and an approval can never slip in just after the month was closed.
 */

function advisoryKey(month: string): string {
  return `period:${month}`;
}

async function lockMonthShared(tx: Pick<Tx, "$executeRaw">, month: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${advisoryKey(month)}))`;
}

async function lockMonthExclusive(tx: Pick<Tx, "$executeRaw">, month: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${advisoryKey(month)}))`;
}

/**
 * Throws PeriodLockedError if `date` falls in a closed business month. Call inside the transaction
 * of every create / edit / approve / reject / cancel of a dated entry (the entry engine does).
 * Returns the month key ("YYYY-MM").
 */
export async function assertPeriodOpen(
  tx: Pick<Tx, "$executeRaw" | "periodLock">,
  date: Date,
  timeZone: string
): Promise<string> {
  const month = toBusinessMonthKey(date, timeZone);
  await lockMonthShared(tx, month);
  const lock = await tx.periodLock.findUnique({
    where: { month },
    select: { isLocked: true },
  });
  if (lock?.isLocked) {
    throw new PeriodLockedError(month);
  }
  return month;
}

type Runner = Pick<typeof prisma, "$transaction">;

/**
 * Closes a finished month. Refuses while any entry dated in it is still PENDING (the admin must
 * approve or reject them first, per 4.10). `snapshot` holds the closing figures for reporting.
 */
export async function lockPeriod(
  actor: EntryActor,
  month: string,
  options: { snapshot?: Prisma.InputJsonValue; now?: Date } = {},
  db: Runner = prisma
): Promise<void> {
  assertPermission(actor.role, "period:lock");
  if (!isValidMonthKey(month)) {
    throw new EntryWorkflowError(`Invalid month "${month}". Use YYYY-MM.`);
  }
  const now = options.now ?? new Date();

  await db.$transaction(async (tx) => {
    const timeZone = await getBusinessTimeZone(tx);
    const { start, endExclusive } = businessMonthRange(month, timeZone);
    if (endExclusive.getTime() > now.getTime()) {
      throw new EntryWorkflowError(`${month} has not ended yet. A month can only be closed after its last day.`);
    }

    await lockMonthExclusive(tx, month);

    const existing = await tx.periodLock.findUnique({ where: { month } });
    if (existing?.isLocked) {
      throw new EntryWorkflowError(`${month} is already closed.`);
    }

    const pending = await countPendingEntriesInRange(tx, start, endExclusive);
    if (pending.length > 0) {
      const detail = pending.map((p) => `${p.count} ${p.type.toLowerCase().replace(/_/g, " ")}`).join(", ");
      throw new EntryWorkflowError(
        `${month} still has pending entries (${detail}). Approve or reject them before closing the month.`
      );
    }

    await tx.periodLock.upsert({
      where: { month },
      create: {
        month,
        isLocked: true,
        lockedById: actor.id,
        lockedAt: now,
        snapshot: options.snapshot ?? undefined,
      },
      update: {
        isLocked: true,
        lockedById: actor.id,
        lockedAt: now,
        snapshot: options.snapshot ?? undefined,
      },
    });

    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: existing ? "PERIOD_RELOCKED" : "PERIOD_LOCKED",
        entity: "PeriodLock",
        entityId: month,
        before: existing ? { isLocked: false, reopenReason: existing.reopenReason } : undefined,
        after: { month, isLocked: true, lockedAt: now.toISOString(), timeZone },
        ip: actor.ip ?? null,
      },
    });
  });
}

/** Reopens a closed month so corrections can be made. A written reason is mandatory and logged. */
export async function reopenPeriod(
  actor: EntryActor,
  month: string,
  reason: string,
  options: { now?: Date } = {},
  db: Runner = prisma
): Promise<void> {
  assertPermission(actor.role, "period:lock");
  const trimmed = reason.trim();
  if (trimmed.length < 3) {
    throw new EntryWorkflowError("A written reason (at least 3 characters) is required to reopen a month.");
  }
  const now = options.now ?? new Date();

  await db.$transaction(async (tx) => {
    await lockMonthExclusive(tx, month);
    const existing = await tx.periodLock.findUnique({ where: { month } });
    if (!existing?.isLocked) {
      throw new EntryWorkflowError(`${month} is not closed.`);
    }

    await tx.periodLock.update({
      where: { month },
      data: { isLocked: false, reopenedById: actor.id, reopenedAt: now, reopenReason: trimmed },
    });

    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: "PERIOD_REOPENED",
        entity: "PeriodLock",
        entityId: month,
        before: { isLocked: true, lockedAt: existing.lockedAt.toISOString() },
        after: { isLocked: false, reopenedAt: now.toISOString(), reason: trimmed },
        ip: actor.ip ?? null,
      },
    });
  });
}
