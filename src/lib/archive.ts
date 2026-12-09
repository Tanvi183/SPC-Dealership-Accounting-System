import type { PaymentMethod } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { UserFacingError } from "@/lib/errors";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";

/**
 * Archive: everything an Admin deleted (invoices, stock-ins, investment / money entries). Nothing is
 * kept in the live tables; the full copy taken at the moment of deletion lives in the audit log
 * (ENTRY_DELETED / MONEY_ENTRY_DELETED), and this reads it back.
 */

export const ARCHIVE_ACTIONS = ["ENTRY_DELETED", "MONEY_ENTRY_DELETED"] as const;

export type ArchiveKind = "Sale" | "StockIn" | "MoneyEntry";
export const ARCHIVE_KIND_LABEL: Record<ArchiveKind, string> = {
  Sale: "Invoice",
  StockIn: "Stock in",
  MoneyEntry: "Investment & money",
};

type Json = Record<string, unknown>;

export interface ArchiveItemLine {
  variantId: string;
  batch: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
}

export interface ArchiveRow {
  id: string;
  kind: ArchiveKind;
  reference: string;
  detail: string;
  /** The entry's own business date (not the deletion date). */
  entryDate: string | null;
  amount: string | null;
  status: string | null;
  deletedAt: Date;
  deletedBy: string;
  partyId: string | null;
  partyName: string | null;
  note: string | null;
  lines: ArchiveItemLine[];
  /** Set once the Admin restored it: when, and where the restored record is. */
  restored?: { at: Date; href: string };
}

const RESTORED_HREF: Record<string, (id: string) => string> = {
  Sale: (id) => `/sales/${id}`,
  StockIn: (id) => `/stock-in/${id}`,
  MoneyEntry: () => "/money",
};

async function restoredMap(archiveIds: string[]): Promise<Map<string, { at: Date; href: string }>> {
  if (archiveIds.length === 0) return new Map();
  const logs = await prisma.auditLog.findMany({
    where: { action: "ENTRY_RESTORED" },
    select: { entity: true, entityId: true, after: true, createdAt: true },
  });
  const wanted = new Set(archiveIds);
  const map = new Map<string, { at: Date; href: string }>();
  for (const l of logs) {
    const archiveId = (l.after as Json | null)?.archiveId;
    if (typeof archiveId === "string" && wanted.has(archiveId) && l.entityId) {
      map.set(archiveId, { at: l.createdAt, href: (RESTORED_HREF[l.entity] ?? (() => "/archive"))(l.entityId) });
    }
  }
  return map;
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : v == null ? null : String(v));

const MONEY_TYPE: Record<string, string> = { INVESTMENT: "Money added", TRANSFER: "Money moved", WITHDRAWAL: "Money deducted" };

function method(v: unknown): string {
  return typeof v === "string" && v in PAYMENT_METHOD_LABEL ? PAYMENT_METHOD_LABEL[v as PaymentMethod] : "—";
}

function lines(items: unknown): ArchiveItemLine[] {
  if (!Array.isArray(items)) return [];
  return items.map((i: Json) => ({
    variantId: String(i.variantId ?? ""),
    batch: String(i.batch ?? ""),
    quantity: String(i.quantity ?? "0"),
    unitPrice: String(i.unitPrice ?? "0"),
    lineTotal: String(i.lineTotal ?? "0"),
  }));
}

export function toArchiveRow(log: {
  id: string;
  entity: string;
  action: string;
  entityId: string | null;
  before: unknown;
  createdAt: Date;
  user: { name: string } | null;
}): ArchiveRow | null {
  const b = (log.before ?? {}) as Json;
  const base = { id: log.id, deletedAt: log.createdAt, deletedBy: log.user?.name ?? "—", note: str(b.note) };
  if (log.entity === "Sale") {
    return {
      ...base,
      kind: "Sale",
      reference: str(b.invoiceNo) ?? "Invoice (no number yet)",
      detail: str(b.buyerName) ?? "",
      entryDate: str(b.entryDate),
      amount: str(b.total),
      status: str(b.status),
      partyId: str(b.customerId),
      partyName: str(b.buyerName),
      lines: lines(b.items),
    };
  }
  if (log.entity === "StockIn") {
    const subtotal = Number(b.subtotal ?? 0);
    const transport = Number(b.transportCost ?? 0);
    return {
      ...base,
      kind: "StockIn",
      reference: str(b.documentNo) ?? "Stock in (no number yet)",
      detail: str(b.supplierRef) ? `Ref ${str(b.supplierRef)}` : "",
      entryDate: str(b.entryDate),
      amount: String(subtotal + transport),
      status: str(b.status),
      partyId: str(b.supplierId),
      partyName: null,
      lines: lines(b.items),
    };
  }
  if (log.entity === "MoneyEntry") {
    const type = String(b.type ?? "");
    const detail =
      type === "TRANSFER" ? `${method(b.from)} → ${method(b.to)}` : type === "WITHDRAWAL" ? `From ${method(b.from)}` : `Into ${method(b.to)}`;
    return {
      ...base,
      kind: "MoneyEntry",
      reference: MONEY_TYPE[type] ?? "Money entry",
      detail,
      entryDate: str(b.date),
      amount: str(b.amount),
      status: null,
      partyId: null,
      partyName: null,
      lines: [],
    };
  }
  return null;
}

export async function listArchive(kind?: ArchiveKind, take = 300): Promise<ArchiveRow[]> {
  const logs = await prisma.auditLog.findMany({
    where: { action: { in: [...ARCHIVE_ACTIONS] }, ...(kind ? { entity: kind } : {}) },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, entity: true, action: true, entityId: true, before: true, createdAt: true, user: { select: { name: true } } },
  });
  const rows = logs.map(toArchiveRow).filter((r): r is ArchiveRow => r !== null);
  const restored = await restoredMap(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, restored: restored.get(r.id) }));
}

export async function getArchiveRow(id: string): Promise<ArchiveRow | null> {
  const log = await prisma.auditLog.findFirst({
    where: { id, action: { in: [...ARCHIVE_ACTIONS] } },
    select: { id: true, entity: true, action: true, entityId: true, before: true, createdAt: true, user: { select: { name: true } } },
  });
  const row = log ? toArchiveRow(log) : null;
  if (!row) return null;
  return { ...row, restored: (await restoredMap([row.id])).get(row.id) };
}

/**
 * Admin only: remove an archived record for good. The full copy is erased; one line (what it was,
 * its amount, who erased it) stays in the Audit Log so the books still show that something was.
 */
export async function purgeArchiveRow(actor: { id: string; role: string; ip?: string | null }, id: string): Promise<ArchiveKind> {
  if (actor.role !== "ADMIN") throw new UserFacingError("Only the Admin can delete records for good.");
  return prisma.$transaction(async (tx) => {
    const log = await tx.auditLog.findFirst({
      where: { id, action: { in: [...ARCHIVE_ACTIONS] } },
      select: { id: true, entity: true, action: true, entityId: true, before: true, createdAt: true, user: { select: { name: true } } },
    });
    const row = log ? toArchiveRow(log) : null;
    if (!log || !row) throw new UserFacingError("This record is no longer in the archive.");
    await tx.auditLog.delete({ where: { id } });
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: "ARCHIVE_PURGED",
        entity: log.entity,
        entityId: id,
        before: { reference: row.reference, detail: row.detail, amount: row.amount, entryDate: row.entryDate, deletedAt: row.deletedAt.toISOString() },
        ip: actor.ip ?? null,
      },
    });
    return row.kind;
  });
}
