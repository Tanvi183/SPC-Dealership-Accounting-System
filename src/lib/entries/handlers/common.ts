import type { EntryStatus, Prisma } from "@prisma/client";
import { UserFacingError } from "@/lib/errors";
import { getInvoicePrefix } from "@/lib/settings";
import { nextDocumentNumber, type DocumentKind } from "@/lib/document-numbers";
import type { EntryContext, EntryHandler, EntrySnapshot, EntryTransition, EntryType, Tx } from "../types";

/**
 * Every entry table has the same approval columns, so load / transition / countPendingInRange
 * are identical apart from the Prisma model. This builds those three for a model.
 */
interface EntryDelegate {
  findUnique(args: {
    where: { id: string };
    select: { id: true; status: true; entryDate: true; createdById: true };
  }): Promise<{ id: string; status: EntryStatus; entryDate: Date; createdById: string } | null>;
  updateMany(args: {
    where: { id: string; status: { in: EntryStatus[] } };
    data: EntryTransition;
  }): Promise<{ count: number }>;
  count(args: { where: { status: EntryStatus; entryDate: { gte: Date; lt: Date } } }): Promise<number>;
}

export function standardHandler(options: {
  type: EntryType;
  entity: string;
  syncTab?: string;
  delegate: (tx: Tx) => unknown;
  onApprove?: EntryHandler["onApprove"];
  onReject?: EntryHandler["onReject"];
  onCancel?: EntryHandler["onCancel"];
  /** Extra filter for the pending count (e.g. leave out records that follow another entry). */
  extraPendingWhere?: Record<string, unknown>;
}): EntryHandler {
  const model = (tx: Tx) => options.delegate(tx) as EntryDelegate;
  return {
    type: options.type,
    entity: options.entity,
    syncTab: options.syncTab,
    async load(tx, id): Promise<EntrySnapshot | null> {
      const row = await model(tx).findUnique({
        where: { id },
        select: { id: true, status: true, entryDate: true, createdById: true },
      });
      return row ? { ...row, label: `${options.entity} ${id}` } : null;
    },
    async transition(tx, id, from, to) {
      const res = await model(tx).updateMany({ where: { id, status: { in: from } }, data: to });
      return res.count;
    },
    countPendingInRange(tx, start, endExclusive) {
      return model(tx).count({ where: { status: "PENDING", entryDate: { gte: start, lt: endExclusive }, ...(options.extraPendingWhere ?? {}) } as never });
    },
    onApprove: options.onApprove,
    onReject: options.onReject,
    onCancel: options.onCancel,
  };
}

/** Document number prefixes: invoices use the settings prefix (e.g. SPC-2026-000001). */
const KIND_PREFIX: Record<Exclude<DocumentKind, "INVOICE">, string> = {
  STOCK_IN: "GRN",
  SALE_RETURN: "RET",
  STOCK_ADJUSTMENT: "ADJ",
};

/** Next gap-free number for a document approved now (call only inside the approval). */
export async function allocateDocumentNumber(ctx: EntryContext, kind: DocumentKind, entryDate: Date): Promise<string> {
  const prefix = kind === "INVOICE" ? await getInvoicePrefix(ctx.tx) : KIND_PREFIX[kind];
  const doc = await nextDocumentNumber(ctx.tx, kind, { date: entryDate, timeZone: ctx.timeZone, prefix });
  return doc.number;
}

/** Refuses to move stock for archived variants (they are hidden from lookup and stock pages). */
export async function assertVariantsActive(tx: Tx, variantIds: string[]): Promise<void> {
  const ids = [...new Set(variantIds)];
  const inactive = await tx.variant.findMany({
    where: {
      id: { in: ids },
      OR: [
        { isActive: false },
        { deletedAt: { not: null } },
        { product: { OR: [{ isActive: false }, { deletedAt: { not: null } }] } },
      ],
    },
    select: { sku: true },
  });
  if (inactive.length > 0) {
    throw new UserFacingError(
      `${inactive.map((v) => v.sku).join(", ")} ${inactive.length === 1 ? "is" : "are"} archived. Restore it in Products first.`
    );
  }
}

/** Small JSON summary of posted movements for the audit log. */
export function movementSummary(count: number, extra: Record<string, Prisma.InputJsonValue | null> = {}) {
  return { movements: count, ...extra } as Prisma.InputJsonValue;
}
