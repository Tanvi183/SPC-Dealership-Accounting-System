import type { EntryStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertPermission, getInitialEntryStatus } from "@/lib/permissions";
import { EntryWorkflowError, isUserFacingError } from "@/lib/errors";
import { assertPeriodOpen } from "@/lib/period-lock";
import { toBusinessDateKey } from "@/lib/business-time";
import { getBusinessTimeZone } from "@/lib/settings";
import { enqueueSyncJob } from "@/lib/sync-queue";
import { getEntryHandler } from "./registry";
import type {
  EntryActor,
  EntryContext,
  EntryHandler,
  EntrySnapshot,
  EntryType,
  Tx,
} from "./types";

/**
 * The single approval workflow for every business entry (System Design Section 3).
 *
 *            create ──► PENDING ──approve──► APPROVED ──cancel──► CANCELLED
 *   (admin: auto-approve)   │                               (reversing entries)
 *                           └──reject──► REJECTED ──resubmit──► PENDING
 *
 * Each step runs in ONE database transaction that also:
 *  - re-checks the actor's permission (server actions verify the session first),
 *  - checks the entry's month is not closed (shared period lock, see period-lock.ts),
 *  - changes status with a conditional update, so two admins cannot both approve,
 *  - runs the module's side effects (stock movements, balances, invoice number),
 *  - writes the audit log, and queues the Google Sheets sync job.
 * Everything succeeds or nothing does. Modules must never change entry status themselves.
 */

type Runner = Pick<typeof prisma, "$transaction">;

const TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const;

const MIN_REASON_LENGTH = 3;

function requireReason(reason: string | undefined, what: string): string {
  const trimmed = (reason ?? "").trim();
  if (trimmed.length < MIN_REASON_LENGTH) {
    throw new EntryWorkflowError(`A written ${what} (at least ${MIN_REASON_LENGTH} characters) is required.`);
  }
  return trimmed;
}

async function makeContext(tx: Tx, actor: EntryActor): Promise<EntryContext> {
  return { tx, actor, now: new Date(), timeZone: await getBusinessTimeZone(tx) };
}

async function loadOrThrow(handler: EntryHandler, tx: Tx, id: string): Promise<EntrySnapshot> {
  const entry = await handler.load(tx, id);
  if (!entry) {
    throw new EntryWorkflowError(`${handler.entity} not found.`);
  }
  return entry;
}

function assertStatus(handler: EntryHandler, entry: EntrySnapshot, expected: EntryStatus): void {
  if (entry.status !== expected) {
    throw new EntryWorkflowError(
      `This ${handler.entity.toLowerCase()} is ${entry.status.toLowerCase()}, not ${expected.toLowerCase()}.`
    );
  }
}

async function claim(
  handler: EntryHandler,
  ctx: EntryContext,
  id: string,
  from: EntryStatus,
  to: Parameters<EntryHandler["transition"]>[3]
): Promise<void> {
  const count = await handler.transition(ctx.tx, id, [from], to);
  if (count !== 1) {
    throw new EntryWorkflowError(
      `This ${handler.entity.toLowerCase()} was changed by someone else just now. Refresh and try again.`
    );
  }
}

async function audit(
  ctx: EntryContext,
  handler: EntryHandler,
  entryId: string,
  action: string,
  before: Prisma.InputJsonValue | undefined,
  after: Prisma.InputJsonValue
): Promise<void> {
  await ctx.tx.auditLog.create({
    data: {
      userId: ctx.actor.id,
      action,
      entity: handler.entity,
      entityId: entryId,
      before,
      after,
      ip: ctx.actor.ip ?? null,
    },
  });
}

async function approveWithinTx(
  ctx: EntryContext,
  handler: EntryHandler,
  id: string,
  options: { note?: string; autoApproved?: boolean; edit?: EditHook }
): Promise<void> {
  let entry = await loadOrThrow(handler, ctx.tx, id);
  assertStatus(handler, entry, "PENDING");
  await assertPeriodOpen(ctx.tx, entry.entryDate, ctx.timeZone);

  if (options.edit) {
    // Admin "edit before approving" (Section 3): the change is applied and logged first.
    const changes = await options.edit(ctx, entry);
    entry = await loadOrThrow(handler, ctx.tx, id);
    assertStatus(handler, entry, "PENDING");
    await assertPeriodOpen(ctx.tx, entry.entryDate, ctx.timeZone); // the date may have changed
    assertNotFutureDated(ctx, entry.entryDate);
    await audit(ctx, handler, id, "ENTRY_EDITED_BEFORE_APPROVAL", undefined, {
      type: handler.type,
      changes: changes ?? null,
    });
  }

  await claim(handler, ctx, id, "PENDING", {
    status: "APPROVED",
    approvedById: ctx.actor.id,
    approvedAt: ctx.now,
    rejectReason: null,
  });

  const effects = handler.onApprove ? await handler.onApprove(ctx, entry) : undefined;

  await audit(ctx, handler, id, "ENTRY_APPROVED", { status: "PENDING" }, {
    type: handler.type,
    status: "APPROVED",
    autoApproved: Boolean(options.autoApproved),
    note: options.note?.trim() || null,
    effects: effects ?? null,
  });

  if (handler.syncTab) {
    await enqueueSyncJob(ctx.tx, { entity: handler.entity, entityId: id, action: "APPROVED", tab: handler.syncTab });
  }
}

/** Module callback that changes an entry's own fields; returns a JSON description for the audit log. */
export type EditHook = (ctx: EntryContext, entry: EntrySnapshot) => Promise<Prisma.InputJsonValue | void>;

/**
 * Entries record what already happened: a date after today (in the business time zone) is refused,
 * so nothing lands in a future month that could not yet be checked or closed.
 */
function assertNotFutureDated(ctx: EntryContext, entryDate: Date): void {
  if (toBusinessDateKey(entryDate, ctx.timeZone) > toBusinessDateKey(ctx.now, ctx.timeZone)) {
    throw new EntryWorkflowError("The entry date cannot be in the future.");
  }
}

/**
 * Creates an entry. The module's `create` callback must insert the row with status PENDING and
 * createdById = actor.id, and return its id. Admin entries are then approved in the same
 * transaction through exactly the same path as a manual approval.
 */
export async function createEntry(
  actor: EntryActor,
  type: EntryType,
  input: {
    entryDate: Date;
    create: (ctx: EntryContext) => Promise<string>;
  },
  db: Runner = prisma
): Promise<{ id: string; status: "PENDING" | "APPROVED" }> {
  assertPermission(actor.role, "entries:create");
  const handler = getEntryHandler(type);
  const autoApprove = getInitialEntryStatus(actor.role) === "APPROVED";

  return db.$transaction(async (tx) => {
    const ctx = await makeContext(tx, actor);
    await assertPeriodOpen(tx, input.entryDate, ctx.timeZone);

    const id = await input.create(ctx);
    const entry = await loadOrThrow(handler, tx, id);
    if (entry.status !== "PENDING" || entry.createdById !== actor.id) {
      throw new Error(`${handler.type} create() must insert a PENDING row owned by the actor`);
    }
    // Defensive: the stored date decides the month, not the date the caller claimed.
    await assertPeriodOpen(tx, entry.entryDate, ctx.timeZone);
    assertNotFutureDated(ctx, entry.entryDate);

    await audit(ctx, handler, id, "ENTRY_CREATED", undefined, {
      type: handler.type,
      status: "PENDING",
      entryDate: entry.entryDate.toISOString(),
    });

    if (autoApprove) {
      await approveWithinTx(ctx, handler, id, { autoApproved: true });
      return { id, status: "APPROVED" as const };
    }
    return { id, status: "PENDING" as const };
  }, TX_OPTIONS);
}

/** Admin approval of a PENDING entry, optionally editing it first (the edit is logged). */
export async function approveEntry(
  actor: EntryActor,
  type: EntryType,
  id: string,
  options: { note?: string; edit?: EditHook } = {},
  db: Runner = prisma
): Promise<void> {
  assertPermission(actor.role, "entries:approve");
  const handler = getEntryHandler(type);
  await db.$transaction(async (tx) => {
    const ctx = await makeContext(tx, actor);
    await approveWithinTx(ctx, handler, id, options);
  }, TX_OPTIONS);
}

/**
 * Approves several entries. Each runs in its own transaction, so one failure (for example not
 * enough stock) does not undo the others; failures are reported per entry.
 */
export async function approveEntries(
  actor: EntryActor,
  type: EntryType,
  ids: string[],
  options: { note?: string } = {},
  db: Runner = prisma
): Promise<{ approved: string[]; failed: Array<{ id: string; error: string }> }> {
  assertPermission(actor.role, "entries:approve");
  const approved: string[] = [];
  const failed: Array<{ id: string; error: string }> = [];
  for (const id of [...new Set(ids)]) {
    try {
      await approveEntry(actor, type, id, options, db);
      approved.push(id);
    } catch (error) {
      if (isUserFacingError(error)) {
        failed.push({ id, error: error.message });
      } else {
        console.error("Batch approval failed", id, error);
        failed.push({ id, error: "Approval failed." });
      }
    }
  }
  return { approved, failed };
}

/** Admin rejection of a PENDING entry. The reason is mandatory and shown to the manager. */
export async function rejectEntry(
  actor: EntryActor,
  type: EntryType,
  id: string,
  reason: string,
  db: Runner = prisma
): Promise<void> {
  assertPermission(actor.role, "entries:approve");
  const handler = getEntryHandler(type);
  const trimmed = requireReason(reason, "rejection reason");

  await db.$transaction(async (tx) => {
    const ctx = await makeContext(tx, actor);
    const entry = await loadOrThrow(handler, tx, id);
    assertStatus(handler, entry, "PENDING");
    await assertPeriodOpen(tx, entry.entryDate, ctx.timeZone);

    await claim(handler, ctx, id, "PENDING", { status: "REJECTED", rejectReason: trimmed });
    if (handler.onReject) await handler.onReject(ctx, entry);
    await audit(ctx, handler, id, "ENTRY_REJECTED", { status: "PENDING" }, {
      type: handler.type,
      status: "REJECTED",
      reason: trimmed,
    });
  }, TX_OPTIONS);
}

/**
 * The creator edits their own REJECTED entry and sends it back for review. The previous
 * rejection reason is kept in the audit log.
 */
export async function resubmitEntry(
  actor: EntryActor,
  type: EntryType,
  id: string,
  edit: EditHook,
  db: Runner = prisma
): Promise<void> {
  assertPermission(actor.role, "entries:create");
  const handler = getEntryHandler(type);

  await db.$transaction(async (tx) => {
    const ctx = await makeContext(tx, actor);
    const before = await loadOrThrow(handler, tx, id);
    if (before.createdById !== actor.id) {
      throw new EntryWorkflowError("Only the person who created this entry can edit and resubmit it.");
    }
    assertStatus(handler, before, "REJECTED");
    await assertPeriodOpen(tx, before.entryDate, ctx.timeZone);

    const changes = await edit(ctx, before);
    const after = await loadOrThrow(handler, tx, id);
    assertStatus(handler, after, "REJECTED");
    await assertPeriodOpen(tx, after.entryDate, ctx.timeZone);
    assertNotFutureDated(ctx, after.entryDate);

    await claim(handler, ctx, id, "REJECTED", {
      status: "PENDING",
      rejectReason: null,
      approvedById: null,
      approvedAt: null,
    });
    await audit(ctx, handler, id, "ENTRY_RESUBMITTED", { status: "REJECTED" }, {
      type: handler.type,
      status: "PENDING",
      changes: changes ?? null,
    });
  }, TX_OPTIONS);
}

/**
 * Admin cancellation of an APPROVED entry (System Design 3 & 9): the record stays, its effects
 * are reversed by counter-entries (handler.onCancel), and a reason is mandatory.
 */
export async function cancelEntry(
  actor: EntryActor,
  type: EntryType,
  id: string,
  reason: string,
  db: Runner = prisma
): Promise<void> {
  assertPermission(actor.role, "entries:edit_approved");
  const handler = getEntryHandler(type);
  const trimmed = requireReason(reason, "cancellation reason");
  if (!handler.onCancel) {
    throw new EntryWorkflowError(`${handler.entity} entries cannot be cancelled.`);
  }

  await db.$transaction(async (tx) => {
    const ctx = await makeContext(tx, actor);
    const entry = await loadOrThrow(handler, tx, id);
    assertStatus(handler, entry, "APPROVED");
    // Cancelling changes the figures of the entry's own month, so that month must be open.
    await assertPeriodOpen(tx, entry.entryDate, ctx.timeZone);

    await claim(handler, ctx, id, "APPROVED", {
      status: "CANCELLED",
      cancelledById: actor.id,
      cancelledAt: ctx.now,
      cancelReason: trimmed,
    });
    const effects = await handler.onCancel!(ctx, entry);

    await audit(ctx, handler, id, "ENTRY_CANCELLED", { status: "APPROVED" }, {
      type: handler.type,
      status: "CANCELLED",
      reason: trimmed,
      effects: effects ?? null,
    });

    if (handler.syncTab) {
      await enqueueSyncJob(tx, { entity: handler.entity, entityId: id, action: "CANCELLED", tab: handler.syncTab });
    }
  }, TX_OPTIONS);
}

/**
 * Admin correction of an APPROVED entry in place (e.g. a stock-in typed with the wrong quantity or
 * cost). It keeps its number and stays approved; the module's `apply` callback rewrites the
 * entry and replaces its effects (stock movements are reversed and re-posted, so the stock
 * history keeps both). A reason is mandatory, and the old and new values go to the audit log.
 * The month of the old date and of the new date must both be open.
 */
export async function editApprovedEntry(
  actor: EntryActor,
  type: EntryType,
  id: string,
  reason: string,
  apply: EditHook,
  db: Runner = prisma
): Promise<void> {
  assertPermission(actor.role, "entries:edit_approved");
  const handler = getEntryHandler(type);
  const trimmed = requireReason(reason, "reason for the change");

  await db.$transaction(async (tx) => {
    const ctx = await makeContext(tx, actor);
    const before = await loadOrThrow(handler, tx, id);
    assertStatus(handler, before, "APPROVED");
    await assertPeriodOpen(tx, before.entryDate, ctx.timeZone);

    const changes = await apply(ctx, before);

    const after = await loadOrThrow(handler, tx, id);
    assertStatus(handler, after, "APPROVED");
    await assertPeriodOpen(tx, after.entryDate, ctx.timeZone); // the date may have changed
    assertNotFutureDated(ctx, after.entryDate);

    await audit(ctx, handler, id, "ENTRY_EDITED_AFTER_APPROVAL", { status: "APPROVED", entryDate: before.entryDate.toISOString() }, {
      type: handler.type,
      status: "APPROVED",
      reason: trimmed,
      changes: changes ?? null,
    });
  }, TX_OPTIONS);
}

/**
 * Admin only: permanently delete a stock-in that is not APPROVED (pending, rejected or cancelled).
 * Approved entries must be cancelled first, so stock and the company balance are reversed. A
 * cancelled entry's stock movements stay (the delivery and its reversal net to zero; the stock
 * history is append-only), and a full copy of the entry is kept in the audit log.
 */
export async function deleteStockIn(actor: EntryActor, id: string, db: Runner = prisma): Promise<void> {
  if (actor.role !== "ADMIN") throw new EntryWorkflowError("Only the Admin can delete entries.");
  await db.$transaction(async (tx) => {
    const ctx = await makeContext(tx, actor);
    const doc = await tx.stockIn.findUnique({ where: { id }, include: { items: true, expenses: true } });
    if (!doc) throw new EntryWorkflowError("Stock in not found.");
    if (doc.status === "APPROVED") {
      throw new EntryWorkflowError("Approved deliveries cannot be deleted. Cancel it first: that takes the stock back out and corrects the company balance.");
    }
    await assertPeriodOpen(tx, doc.entryDate, ctx.timeZone);

    await tx.entryChangeRequest.deleteMany({ where: { entryType: "STOCK_IN", entryId: id, status: "PENDING" } });
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: "ENTRY_DELETED",
        entity: "StockIn",
        entityId: id,
        before: JSON.parse(JSON.stringify(doc)) as Prisma.InputJsonValue,
        after: { deleted: true, documentNo: doc.documentNo, status: doc.status },
        ip: actor.ip ?? null,
      },
    });
    // Its delivery costs go with it (none of them count: the delivery was not approved or was cancelled).
    await tx.expense.deleteMany({ where: { stockInId: id } });
    const removed = await tx.stockIn.deleteMany({ where: { id, status: doc.status } });
    if (removed.count !== 1) throw new EntryWorkflowError("This stock in was changed by someone else just now. Refresh and try again.");
  }, TX_OPTIONS);
}

/**
 * Admin only: permanently delete a sale invoice in any status. An APPROVED sale is cancelled
 * first inside the same transaction (its stock comes back through REVERSAL movements, so the
 * append-only stock history still balances), then the invoice is removed. Its money effects go
 * with it: the amount paid at the sale and the customer's due both live on the sale row.
 * Refused while returns or live payments point at it, and a full copy stays in the audit log.
 */
export async function deleteSale(actor: EntryActor, id: string, db: Runner = prisma): Promise<void> {
  if (actor.role !== "ADMIN") throw new EntryWorkflowError("Only the Admin can delete invoices.");
  const handler = getEntryHandler("SALE");
  await db.$transaction(async (tx) => {
    const ctx = await makeContext(tx, actor);
    const doc = await tx.sale.findUnique({ where: { id }, include: { items: true } });
    if (!doc) throw new EntryWorkflowError("Sale not found.");
    await assertPeriodOpen(tx, doc.entryDate, ctx.timeZone);
    const label = doc.invoiceNo ?? "This sale";

    const returns = await tx.saleReturn.count({ where: { saleId: id } });
    if (returns > 0) {
      throw new EntryWorkflowError(`${label} has ${returns === 1 ? "a return" : `${returns} returns`} recorded against it. Returns keep their invoice, so it cannot be deleted. Cancel the sale instead.`);
    }
    const payments = await tx.payment.count({ where: { saleId: id, status: { in: ["PENDING", "APPROVED"] } } });
    if (payments > 0) {
      throw new EntryWorkflowError(`${label} has ${payments === 1 ? "a payment" : `${payments} payments`} recorded against it. Cancel or reject those payments first, then delete the invoice.`);
    }
    // Rejected or cancelled payments never counted; they only lose the link to the invoice.
    await tx.payment.updateMany({ where: { saleId: id }, data: { saleId: null } });

    let effects: unknown = null;
    if (doc.status === "APPROVED") {
      const entry = await loadOrThrow(handler, tx, id);
      await claim(handler, ctx, id, "APPROVED", {
        status: "CANCELLED",
        cancelledById: actor.id,
        cancelledAt: ctx.now,
        cancelReason: "Deleted by Admin",
      });
      effects = (await handler.onCancel!(ctx, entry)) ?? null;
    }

    await tx.entryChangeRequest.deleteMany({ where: { entryType: "SALE", entryId: id, status: "PENDING" } });
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: "ENTRY_DELETED",
        entity: "Sale",
        entityId: id,
        before: JSON.parse(JSON.stringify(doc)) as Prisma.InputJsonValue,
        after: { deleted: true, invoiceNo: doc.invoiceNo, status: doc.status, reversed: effects } as Prisma.InputJsonValue,
        ip: actor.ip ?? null,
      },
    });
    const expected = doc.status === "APPROVED" ? "CANCELLED" : doc.status;
    const removed = await tx.sale.deleteMany({ where: { id, status: expected } });
    if (removed.count !== 1) throw new EntryWorkflowError("This sale was changed by someone else just now. Refresh and try again.");
    if (handler.syncTab && doc.status === "APPROVED") {
      await enqueueSyncJob(tx, { entity: handler.entity, entityId: id, action: "CANCELLED", tab: handler.syncTab });
    }
  }, TX_OPTIONS);
}
