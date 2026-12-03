import type { EntryStatus, Role } from "@prisma/client";
import type { z } from "zod";
import { hasPermission } from "@/lib/permissions";
import { UserFacingError } from "@/lib/errors";

/**
 * Who sees which entries (System Design 2): Admin and Shareholder see everything; a Manager sees
 * approved/cancelled entries plus their own (pending, rejected...).
 */
export interface Viewer {
  id: string;
  role: Role;
}

export function canViewAllEntries(role: Role): boolean {
  return hasPermission(role, "history:view_all");
}

/** Prisma `where` fragment limiting an entry list to what the viewer may see. */
export function visibleEntriesWhere(viewer: Viewer) {
  if (canViewAllEntries(viewer.role)) return {};
  return {
    OR: [{ status: { in: ["APPROVED", "CANCELLED"] as EntryStatus[] } }, { createdById: viewer.id }],
  };
}

/**
 * Supplier payments reveal what the business pays for goods, so viewers without cost access
 * (Managers) only see the ones they entered themselves.
 */
export function visiblePaymentsWhere(viewer: Viewer) {
  if (hasPermission(viewer.role, "catalog:view_cost")) return {};
  return { NOT: { type: "SUPPLIER_OUT" as const, createdById: { not: viewer.id } } };
}

export function canSeePayment(viewer: Viewer, p: { type: string; status: EntryStatus; createdById: string }): boolean {
  if (p.type === "SUPPLIER_OUT" && !hasPermission(viewer.role, "catalog:view_cost") && p.createdById !== viewer.id) return false;
  return canSeeEntry(viewer, p);
}

export function canSeeEntry(viewer: Viewer, entry: { status: EntryStatus; createdById: string }): boolean {
  return (
    canViewAllEntries(viewer.role) ||
    entry.createdById === viewer.id ||
    entry.status === "APPROVED" ||
    entry.status === "CANCELLED"
  );
}

/**
 * Cost figures (purchase prices, unit costs, stock value, profit) are for Admin and Shareholder
 * only. A Manager still sees the prices they typed themselves (stock-in purchase prices), never
 * costs the system works out (landed, average or sale cost).
 */
export function canSeeCostOf(viewer: Viewer, entry?: { createdById: string }): boolean {
  return hasPermission(viewer.role, "catalog:view_cost") || (entry !== undefined && entry.createdById === viewer.id);
}

/** Parses input with a Zod schema; the first problem becomes a message for the user. */
export function parseInput<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue?.path.length ? describePath(issue.path) : "";
    throw new UserFacingError(`${where}${issue?.message ?? "Invalid input."}`);
  }
  return result.data;
}

function describePath(path: Array<string | number>): string {
  const lineIdx = path.indexOf("lines");
  if (lineIdx >= 0 && typeof path[lineIdx + 1] === "number") return `Line ${(path[lineIdx + 1] as number) + 1}: `;
  return "";
}

export const STATUS_LABEL: Record<EntryStatus, string> = {
  DRAFT: "Draft",
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};
