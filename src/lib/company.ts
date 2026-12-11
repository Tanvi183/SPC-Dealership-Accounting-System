import { prisma } from "@/lib/prisma";
import { ZERO, dec, type Decimal } from "@/lib/money";
import { supplierLedger, type LedgerRow } from "@/lib/party-ledger";

/**
 * Company account. The dealer buys from one company, kept as the oldest active supplier.
 * Everything here is computed from APPROVED stock-ins and payments, like every other balance.
 */

export async function getCompany() {
  return prisma.supplier.findFirst({ where: { deletedAt: null }, orderBy: { createdAt: "asc" } });
}

export async function otherSupplierCount(companyId: string): Promise<number> {
  return prisma.supplier.count({ where: { deletedAt: null, id: { not: companyId } } });
}

export interface DueInfo {
  /** Oldest purchase still (partly) unpaid, after paying the oldest purchases first. */
  date: Date;
  amount: Decimal;
  dueDate: Date;
  overdue: boolean;
}

/**
 * Next payment due under the payment terms. Payments settle the oldest debt first (the opening
 * balance, then purchases by date). Returns null when nothing is owed or no terms are set.
 */
export function nextDue(opening: Decimal, rows: Pick<LedgerRow, "date" | "debit" | "credit">[], termsDays: number, openingDate: Date, now = new Date()): DueInfo | null {
  if (termsDays <= 0) return null;
  const debts: Array<{ date: Date; left: Decimal }> = [];
  if (opening.gt(0)) debts.push({ date: openingDate, left: opening });
  let paid = opening.lt(0) ? opening.negated() : ZERO;
  for (const r of [...rows].sort((a, b) => a.date.getTime() - b.date.getTime())) {
    if (r.debit.gt(0)) debts.push({ date: r.date, left: r.debit });
    paid = paid.plus(r.credit);
  }
  for (const d of debts) {
    const use = Decimal_min(paid, d.left);
    d.left = d.left.minus(use);
    paid = paid.minus(use);
    if (d.left.gt(0)) {
      const dueDate = new Date(d.date.getTime() + termsDays * 86_400_000);
      return { date: d.date, amount: d.left, dueDate, overdue: dueDate.getTime() < now.getTime() };
    }
  }
  return null;
}

/**
 * What is still unpaid on each purchase when all money paid (with deliveries and later payments)
 * settles the oldest debt first: the opening balance, then purchases by date.
 */
export function unpaidByPurchase(opening: Decimal, purchases: Array<{ id: string; date: Date; amount: Decimal }>, totalPaid: Decimal): Map<string, Decimal> {
  let left = totalPaid.minus(opening.gt(0) ? opening : ZERO).plus(opening.lt(0) ? opening.negated() : ZERO);
  if (left.lt(0)) left = ZERO;
  const out = new Map<string, Decimal>();
  for (const p of [...purchases].sort((a, b) => a.date.getTime() - b.date.getTime())) {
    const use = Decimal_min(left, p.amount);
    out.set(p.id, p.amount.minus(use));
    left = left.minus(use);
  }
  return out;
}

function Decimal_min(a: Decimal, b: Decimal): Decimal {
  return a.lt(b) ? a : b;
}

export interface CompanySummary {
  rows: LedgerRow[];
  owed: Decimal;
  creditLimit: Decimal;
  /** 0-100+, null when no limit is set. */
  creditUsedPct: number | null;
  lastPayment: { date: Date; amount: Decimal } | null;
  due: DueInfo | null;
  /** Date shown on the opening-balance row: when the company was added, or the first entry if that is earlier. */
  openingDate: Date;
}

export async function companySummary(company: { id: string; openingBalance: Decimal; creditLimit: Decimal; paymentTermsDays: number; createdAt: Date }): Promise<CompanySummary> {
  const rows = await supplierLedger(company.id, company.openingBalance);
  const owed = rows.length ? rows[rows.length - 1]!.balance : company.openingBalance;
  const limit = dec(company.creditLimit);
  const payments = rows.filter((r) => r.credit.gt(0));
  const last = payments.at(-1);
  return {
    rows,
    owed,
    creditLimit: limit,
    creditUsedPct: limit.gt(0) ? Math.max(0, Math.round(owed.div(limit).times(100).toNumber())) : null,
    lastPayment: last ? { date: last.date, amount: last.credit } : null,
    due: nextDue(company.openingBalance, rows, company.paymentTermsDays, company.createdAt),
    openingDate: rows.length && rows[0]!.date < company.createdAt ? rows[0]!.date : company.createdAt,
  };
}
