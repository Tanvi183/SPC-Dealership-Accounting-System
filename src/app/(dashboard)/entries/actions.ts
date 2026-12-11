"use server";

import { revalidatePath } from "next/cache";
import { handleActionError, requirePermission } from "@/lib/auth-guards";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import type { Permission } from "@/lib/permissions";
import { UserFacingError } from "@/lib/errors";
import "@/lib/entries/handlers";
import { approveEntries, approveEntry, cancelEntry, deleteStockIn, rejectEntry } from "@/lib/entries/engine";
import type { EntryActor, EntryType } from "@/lib/entries/types";
import { decideEntryChange, requestEntryChange } from "@/lib/entries/change-requests";
import { editApprovedStockIn, saveStockIn } from "@/lib/modules/stock-in";
import { editApprovedSale, saveSale } from "@/lib/modules/sales";
import { saveSaleReturn } from "@/lib/modules/returns";
import { saveAdjustment } from "@/lib/modules/adjustments";
import {
  archiveExpenseCategory,
  createExpenseCategory,
  saveExpense,
  savePartner,
  archivePartner,
  savePartnerTransaction,
  savePayment,
} from "@/lib/modules/money-entries";
import { createParty, setPartyArchived, updateParty, type PartyKind } from "@/lib/modules/parties";

export interface EntryActionResult {
  ok: boolean;
  error?: string;
  code?: "FORBIDDEN";
  id?: string;
  status?: "PENDING" | "APPROVED";
}

const ENTRY_TYPES: EntryType[] = [
  "STOCK_IN",
  "SALE",
  "SALE_RETURN",
  "STOCK_ADJUSTMENT",
  "EXPENSE",
  "PAYMENT",
  "PARTNER_TRANSACTION",
];

function assertType(type: string): EntryType {
  if (!ENTRY_TYPES.includes(type as EntryType)) throw new UserFacingError("Unknown entry type.");
  return type as EntryType;
}

async function actorFor(permission: Permission): Promise<EntryActor> {
  const session = await requirePermission(permission);
  return { id: session.user.id, role: session.user.role, ip: await getRequestIp() };
}

function refresh() {
  // Entries feed stock, balances, the dashboard, reports and the approvals badge.
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------------------------------------
// Entries: create or fix-and-resubmit (Admin entries are approved immediately by the engine)
// ---------------------------------------------------------------------------------------------

export async function saveEntryAction(type: string, input: unknown, existingId?: string): Promise<EntryActionResult> {
  try {
    const entryType = assertType(type);
    // Partner transactions are Admin-only (Managers do not see partners).
    const actor = await actorFor(entryType === "PARTNER_TRANSACTION" ? "partners:manage" : "entries:create");
    const save = {
      STOCK_IN: saveStockIn,
      SALE: saveSale,
      SALE_RETURN: saveSaleReturn,
      STOCK_ADJUSTMENT: saveAdjustment,
      EXPENSE: saveExpense,
      PAYMENT: savePayment,
      PARTNER_TRANSACTION: savePartnerTransaction,
    }[entryType];
    const res = await save(actor, input, existingId || undefined);
    refresh();
    return { ok: true, id: res.id, status: res.status };
  } catch (error) {
    return handleActionError(error, "Could not save the entry.");
  }
}

/** Admin corrects an APPROVED stock-in in place (same GRN, stock and balance recalculated). */
export async function editApprovedStockInAction(id: string, input: unknown, reason: string): Promise<EntryActionResult> {
  try {
    const actor = await actorFor("entries:edit_approved");
    const res = await editApprovedStockIn(actor, id, input, reason);
    refresh();
    return { ok: true, id: res.id, status: res.status };
  } catch (error) {
    return handleActionError(error, "Could not save the changes.");
  }
}

// ---------------------------------------------------------------------------------------------
// Admin workflow: approve, reject, cancel
// ---------------------------------------------------------------------------------------------

export async function approveEntryAction(type: string, id: string, note = ""): Promise<EntryActionResult> {
  try {
    const actor = await actorFor("entries:approve");
    await approveEntry(actor, assertType(type), id, { note });
    refresh();
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not approve the entry.");
  }
}

export async function approveManyEntriesAction(
  items: Array<{ type: string; id: string }>
): Promise<{ ok: boolean; approved: number; failed: Array<{ id: string; error: string }>; error?: string }> {
  try {
    const actor = await actorFor("entries:approve");
    const byType = new Map<EntryType, string[]>();
    for (const item of items.slice(0, 100)) {
      const t = assertType(item.type);
      byType.set(t, [...(byType.get(t) ?? []), item.id]);
    }
    let approved = 0;
    const failed: Array<{ id: string; error: string }> = [];
    for (const [type, ids] of byType) {
      const res = await approveEntries(actor, type, ids);
      approved += res.approved.length;
      failed.push(...res.failed);
    }
    refresh();
    return { ok: approved > 0 || failed.length === 0, approved, failed };
  } catch (error) {
    const r = handleActionError(error, "Batch approval failed.");
    return { ok: false, approved: 0, failed: [], error: r.error };
  }
}

export async function rejectEntryAction(type: string, id: string, reason: string): Promise<EntryActionResult> {
  try {
    const actor = await actorFor("entries:approve");
    await rejectEntry(actor, assertType(type), id, reason);
    refresh();
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not reject the entry.");
  }
}

export async function cancelEntryAction(type: string, id: string, reason: string): Promise<EntryActionResult> {
  try {
    const actor = await actorFor("entries:edit_approved");
    await cancelEntry(actor, assertType(type), id, reason);
    refresh();
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not cancel the entry.");
  }
}

/** Admin only: permanently delete a stock-in that is not approved (see deleteStockIn). */
export async function deleteStockInAction(id: string): Promise<EntryActionResult> {
  try {
    const actor = await actorFor("entries:edit_approved");
    await deleteStockIn(actor, id);
    refresh();
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not delete the entry.");
  }
}

/**
 * Admin corrects an APPROVED sale invoice in place (same invoice number; stock and the customer
 * due recalculated). Invoices are never deleted: a wrong one is edited, or cancelled.
 */
export async function editApprovedSaleAction(id: string, input: unknown, reason: string): Promise<EntryActionResult> {
  try {
    const actor = await actorFor("entries:edit_approved");
    const res = await editApprovedSale(actor, id, input, reason);
    refresh();
    return { ok: true, id: res.id, status: res.status };
  } catch (error) {
    return handleActionError(error, "Could not save the changes.");
  }
}

/** Manager: ask the Admin to cancel or correct one of their own APPROVED entries. */
export async function requestEntryChangeAction(
  type: string,
  id: string,
  reason: string,
  wantsCorrection: boolean
): Promise<EntryActionResult> {
  try {
    const actor = await actorFor("entries:request_change");
    await requestEntryChange(actor, assertType(type), id, { reason, wantsCorrection });
    refresh();
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not send the request.");
  }
}

/** Admin: approve (cancels the entry) or reject a Manager's change request. */
export async function decideEntryChangeAction(requestId: string, decision: "APPROVE" | "REJECT", note: string): Promise<EntryActionResult> {
  try {
    const actor = await actorFor("entries:edit_approved");
    await decideEntryChange(actor, requestId, decision === "APPROVE" ? "APPROVE" : "REJECT", note);
    refresh();
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not decide the request.");
  }
}

// ---------------------------------------------------------------------------------------------
// Suppliers and customers
// ---------------------------------------------------------------------------------------------

function assertKind(kind: string): PartyKind {
  if (kind !== "supplier" && kind !== "customer") throw new UserFacingError("Unknown party type.");
  return kind;
}

export async function createPartyAction(kind: string, input: unknown): Promise<EntryActionResult & { name?: string }> {
  try {
    const k = assertKind(kind);
    // Suppliers: Admin only. Customers: Admin, and Managers while selling (no opening balance).
    const session = await requirePermission(k === "supplier" ? "parties:manage" : "customers:create");
    const canManage = session.user.role === "ADMIN";
    const row = await createParty(k, { id: session.user.id, ip: await getRequestIp() }, input, {
      allowOpeningBalance: canManage,
      // A Manager's new customer waits for the Admin before it can be used on an approved sale.
      pendingApproval: !canManage && k === "customer",
    });
    refresh();
    return { ok: true, id: row.id, name: row.name };
  } catch (error) {
    return handleActionError(error, `Could not add the ${kind}.`);
  }
}

/** Admin: approve a Manager-added customer, or reject it (it is archived). */
export async function decideCustomerAction(id: string, decision: "APPROVE" | "REJECT"): Promise<EntryActionResult> {
  try {
    const session = await requirePermission("entries:approve");
    const ip = await getRequestIp();
    await prisma.$transaction(async (tx) => {
      const c = await tx.customer.findFirst({ where: { id, deletedAt: null, approvalStatus: "PENDING" } });
      if (!c) throw new UserFacingError("This customer is not waiting for approval.");
      await tx.customer.update({
        where: { id },
        data: decision === "APPROVE" ? { approvalStatus: "APPROVED" } : { approvalStatus: "APPROVED", isActive: false, deletedAt: new Date() },
      });
      await tx.auditLog.create({
        data: { userId: session.user.id, action: decision === "APPROVE" ? "CUSTOMER_APPROVED" : "CUSTOMER_REJECTED", entity: "Customer", entityId: id, after: { name: c.name }, ip },
      });
    });
    refresh();
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not save the decision.");
  }
}

export async function updatePartyAction(kind: string, id: string, input: unknown): Promise<EntryActionResult> {
  try {
    const session = await requirePermission("parties:manage");
    await updateParty(assertKind(kind), { id: session.user.id, ip: await getRequestIp() }, id, input);
    refresh();
    return { ok: true };
  } catch (error) {
    return handleActionError(error, `Could not update the ${kind}.`);
  }
}

export async function archivePartyAction(kind: string, id: string, archived: boolean): Promise<EntryActionResult> {
  try {
    const session = await requirePermission("parties:manage");
    await setPartyArchived(assertKind(kind), { id: session.user.id, ip: await getRequestIp() }, id, archived);
    refresh();
    return { ok: true };
  } catch (error) {
    return handleActionError(error, `Could not ${archived ? "archive" : "restore"} the ${kind}.`);
  }
}

// ---------------------------------------------------------------------------------------------
// Expense categories and partners (Admin)
// ---------------------------------------------------------------------------------------------

export async function createExpenseCategoryAction(name: string): Promise<EntryActionResult> {
  try {
    const session = await requirePermission("parties:manage");
    const id = await createExpenseCategory({ id: session.user.id, ip: await getRequestIp() }, name);
    refresh();
    return { ok: true, id };
  } catch (error) {
    return handleActionError(error, "Could not add the category.");
  }
}

export async function archiveExpenseCategoryAction(id: string): Promise<EntryActionResult> {
  try {
    const session = await requirePermission("parties:manage");
    await archiveExpenseCategory({ id: session.user.id, ip: await getRequestIp() }, id);
    refresh();
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not archive the category.");
  }
}

export async function archivePartnerAction(id: string): Promise<EntryActionResult> {
  try {
    const session = await requirePermission("partners:manage");
    await archivePartner({ id: session.user.id, ip: await getRequestIp() }, String(id));
    refresh();
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not archive the partner.");
  }
}

export async function savePartnerAction(input: unknown, id?: string): Promise<EntryActionResult> {
  try {
    const session = await requirePermission("partners:manage");
    await savePartner({ id: session.user.id, ip: await getRequestIp() }, input, id || undefined);
    refresh();
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not save the partner.");
  }
}

