import { buyerLabel } from "@/lib/walk-in";
import { prisma } from "@/lib/prisma";
import type { EntryType } from "@/lib/entries/types";

/** Where each entry type lives in the UI. */
export const ENTRY_ROUTES: Record<EntryType, { label: string; href: (id: string) => string }> = {
  STOCK_IN: { label: "Stock in", href: (id) => `/stock-in/${id}` },
  SALE: { label: "Sale", href: (id) => `/sales/${id}` },
  SALE_RETURN: { label: "Return", href: (id) => `/returns/${id}` },
  STOCK_ADJUSTMENT: { label: "Adjustment", href: (id) => `/stock-adjustments/${id}` },
  EXPENSE: { label: "Expense", href: (id) => `/expenses/${id}` },
  PAYMENT: { label: "Payment", href: (id) => `/payments/${id}` },
  PARTNER_TRANSACTION: { label: "Partner transaction", href: (id) => `/partners/transactions/${id}` },
};

export interface PendingEntryRow {
  type: EntryType;
  id: string;
  entryDate: Date;
  createdAt: Date;
  createdBy: string;
  summary: string;
  status: "PENDING" | "REJECTED";
  rejectReason: string | null;
}

/** Number of PENDING entries (all, or only one user's). */
export async function countPendingEntries(createdById?: string): Promise<number> {
  const where = { status: "PENDING" as const, ...(createdById ? { createdById } : {}) };
  const counts = await Promise.all([
    prisma.stockIn.count({ where }),
    prisma.sale.count({ where }),
    prisma.saleReturn.count({ where }),
    prisma.stockAdjustment.count({ where }),
    prisma.expense.count({ where: { ...where, stockInId: null } }),
    prisma.payment.count({ where }),
    prisma.partnerTransaction.count({ where }),
  ]);
  return counts.reduce((a, b) => a + b, 0);
}

/**
 * Pending entries for the approval queue (Admin: everyone's), or a Manager's own pending and
 * rejected entries. Oldest first so nothing waits forever.
 */
export async function listPendingEntries(opts: { createdById?: string; includeRejected?: boolean; take?: number } = {}): Promise<PendingEntryRow[]> {
  const where = {
    status: { in: opts.includeRejected ? (["PENDING", "REJECTED"] as const) : (["PENDING"] as const) } as { in: Array<"PENDING" | "REJECTED"> },
    ...(opts.createdById ? { createdById: opts.createdById } : {}),
  };
  const take = opts.take ?? 200;
  const base = { orderBy: { createdAt: "asc" as const }, take };
  const who = { createdBy: { select: { name: true } } };
  const [stockIns, sales, returns, adjustments, expenses, payments, partnerTx] = await Promise.all([
    prisma.stockIn.findMany({ where, ...base, include: { ...who, supplier: { select: { name: true } } } }),
    prisma.sale.findMany({ where, ...base, include: { ...who, customer: { select: { name: true, isWalkIn: true } } } }),
    prisma.saleReturn.findMany({ where, ...base, include: { ...who, customer: { select: { name: true } } } }),
    prisma.stockAdjustment.findMany({ where, ...base, include: who }),
    prisma.expense.findMany({ where: { ...where, stockInId: null }, ...base, include: { ...who, category: { select: { name: true } } } }),
    prisma.payment.findMany({ where, ...base, include: { ...who, customer: { select: { name: true } }, supplier: { select: { name: true } } } }),
    prisma.partnerTransaction.findMany({ where, ...base, include: { ...who, partner: { select: { name: true } } } }),
  ]);
  const row = (
    type: EntryType,
    e: { id: string; entryDate: Date; createdAt: Date; createdBy: { name: string }; status: string; rejectReason: string | null },
    summary: string
  ): PendingEntryRow => ({
    type,
    id: e.id,
    entryDate: e.entryDate,
    createdAt: e.createdAt,
    createdBy: e.createdBy.name,
    summary,
    status: e.status as "PENDING" | "REJECTED",
    rejectReason: e.rejectReason,
  });
  const rows = [
    ...stockIns.map((e) => row("STOCK_IN", e, `${e.supplier.name} · goods ${e.subtotal.toFixed(2)}`)),
    ...sales.map((e) => row("SALE", e, `${e.customer.isWalkIn ? `Retail: ${buyerLabel(e)}` : e.customer.name} · total ${e.total.toFixed(2)}`)),
    ...returns.map((e) => row("SALE_RETURN", e, `${e.customer.name} · ${e.total.toFixed(2)} · ${e.reason}`)),
    ...adjustments.map((e) => row("STOCK_ADJUSTMENT", e, e.reason)),
    ...expenses.map((e) => row("EXPENSE", e, `${e.category.name} · ${e.amount.toFixed(2)}`)),
    ...payments.map((e) =>
      row("PAYMENT", e, `${e.type === "CUSTOMER_IN" ? "From" : "To"} ${e.customer?.name ?? e.supplier?.name ?? ""} · ${e.amount.toFixed(2)}`)
    ),
    ...partnerTx.map((e) => row("PARTNER_TRANSACTION", e, `${e.partner.name} · ${e.type.toLowerCase().replace("_", " ")} ${e.amount.toFixed(2)}`)),
  ];
  return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}
