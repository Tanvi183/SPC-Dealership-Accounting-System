import { prisma } from "@/lib/prisma";
import { assertPermission } from "@/lib/permissions";
import { UserFacingError } from "@/lib/errors";
import { writeAuditLog } from "@/lib/audit";
import { cancelEntry } from "./engine";
import { getEntryHandler } from "./registry";
import type { EntryActor, EntryType } from "./types";
import "./handlers";

/**
 * Manager asks the Admin to cancel or correct an APPROVED entry (System Design 3):
 * "Edit or delete of approved records by a manager is a change request. The original stays
 * unchanged until the admin approves it."
 *
 * Approval cancels the entry through the normal engine (counter-entries, audit, period lock), so
 * history is kept. For a correction the Manager then enters a new, correct entry.
 */

export const ENTRY_TYPE_LABEL: Record<EntryType, string> = {
  STOCK_IN: "Stock in",
  SALE: "Sale",
  SALE_RETURN: "Return",
  STOCK_ADJUSTMENT: "Stock adjustment",
  EXPENSE: "Expense",
  PAYMENT: "Payment",
  PARTNER_TRANSACTION: "Partner transaction",
};

export async function requestEntryChange(
  actor: EntryActor,
  type: EntryType,
  id: string,
  input: { reason: string; wantsCorrection: boolean }
): Promise<{ id: string }> {
  assertPermission(actor.role, "entries:request_change");
  const reason = input.reason.trim();
  if (reason.length < 3) throw new UserFacingError("Please explain what is wrong (at least 3 characters).");
  if (reason.length > 1000) throw new UserFacingError("The explanation is too long (1000 characters max).");

  const handler = getEntryHandler(type);
  if (!handler.onCancel) throw new UserFacingError(`${handler.entity} entries cannot be cancelled.`);

  return prisma.$transaction(async (tx) => {
    const entry = await handler.load(tx, id);
    if (!entry) throw new UserFacingError("Entry not found.");
    // Managers may only ask about their own entries (Admins act directly).
    if (entry.createdById !== actor.id) throw new UserFacingError("You can only request changes to entries you created.");
    if (entry.status !== "APPROVED") throw new UserFacingError("Only approved entries need a change request.");

    const open = await tx.entryChangeRequest.findFirst({
      where: { entryType: type, entryId: id, status: "PENDING" },
      select: { id: true },
    });
    if (open) throw new UserFacingError("A request for this entry is already waiting for the Admin.");

    const created = await tx.entryChangeRequest.create({
      data: {
        entryType: type,
        entryId: id,
        entryLabel: entry.label ?? null,
        wantsCorrection: input.wantsCorrection,
        reason,
        requestedById: actor.id,
      },
      select: { id: true },
    });
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: "ENTRY_CHANGE_REQUESTED",
        entity: handler.entity,
        entityId: id,
        after: { requestId: created.id, wantsCorrection: input.wantsCorrection, reason },
        ip: actor.ip ?? null,
      },
    });
    return created;
  });
}

/** Admin approves (cancels the entry) or rejects (note required) a Manager's request. */
export async function decideEntryChange(
  actor: EntryActor,
  requestId: string,
  decision: "APPROVE" | "REJECT",
  note: string
): Promise<void> {
  assertPermission(actor.role, "entries:edit_approved");
  const trimmed = note.trim();
  if (decision === "REJECT" && trimmed.length < 3) throw new UserFacingError("A reason is required to reject a request.");

  const req = await prisma.entryChangeRequest.findUnique({ where: { id: requestId } });
  if (!req || req.status !== "PENDING") throw new UserFacingError("This request was already decided.");
  const type = req.entryType as EntryType;

  if (decision === "APPROVE") {
    // Same engine path as an Admin cancelling directly: reverses effects, respects closed months.
    await cancelEntry(actor, type, req.entryId, `Manager request: ${req.reason}${trimmed ? ` (Admin: ${trimmed})` : ""}`);
  }

  // Conditional update so two Admins cannot both decide.
  const res = await prisma.entryChangeRequest.updateMany({
    where: { id: requestId, status: "PENDING" },
    data: {
      status: decision === "APPROVE" ? "APPROVED" : "REJECTED",
      decidedById: actor.id,
      decidedAt: new Date(),
      decisionNote: trimmed || null,
    },
  });
  if (res.count === 0) throw new UserFacingError("This request was already decided.");

  await writeAuditLog({
    userId: actor.id,
    action: decision === "APPROVE" ? "ENTRY_CHANGE_APPROVED" : "ENTRY_CHANGE_REJECTED",
    entity: getEntryHandler(type).entity,
    entityId: req.entryId,
    after: { requestId, note: trimmed || null },
    ip: actor.ip ?? null,
  });
}
