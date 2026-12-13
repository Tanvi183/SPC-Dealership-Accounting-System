import { prisma } from "@/lib/prisma";
import { ZERO, roundMoney, type Decimal } from "@/lib/money";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";

/**
 * Statement rows for a customer or supplier, built only from APPROVED entries (balances are
 * computed, never stored). "debit" raises what the party owes us (customer) / what we owe
 * (supplier); "credit" lowers it.
 */
export interface LedgerRow {
  date: Date;
  label: string;
  href?: string;
  debit: Decimal;
  credit: Decimal;
  balance: Decimal;
  /** A discount (not money paid): statements total it apart from payments. */
  discount?: boolean;
}

function finish(opening: Decimal, rows: Omit<LedgerRow, "balance">[]): LedgerRow[] {
  rows.sort((a, b) => a.date.getTime() - b.date.getTime());
  let bal = opening;
  return rows.map((r) => {
    bal = roundMoney(bal.plus(r.debit).minus(r.credit));
    return { ...r, balance: bal };
  });
}

export async function customerLedger(customerId: string, opening: Decimal): Promise<LedgerRow[]> {
  const [sales, payments, returns] = await Promise.all([
    prisma.sale.findMany({
      where: { customerId, status: "APPROVED" },
      select: { id: true, invoiceNo: true, entryDate: true, total: true, paidAmount: true, paymentMethod: true },
    }),
    prisma.payment.findMany({
      where: { customerId, status: "APPROVED", type: "CUSTOMER_IN" },
      select: { id: true, entryDate: true, amount: true, discount: true, discountReason: true, method: true, reference: true },
    }),
    prisma.saleReturn.findMany({
      where: { customerId, status: "APPROVED" },
      select: { id: true, documentNo: true, entryDate: true, total: true, refundType: true },
    }),
  ]);
  const rows: Omit<LedgerRow, "balance">[] = [];
  for (const s of sales) {
    rows.push({ date: s.entryDate, label: `Invoice ${s.invoiceNo ?? ""}`, href: `/sales/${s.id}`, debit: s.total, credit: ZERO });
    if (!s.paidAmount.isZero()) {
      rows.push({
        date: s.entryDate,
        label: `Paid with invoice ${s.invoiceNo ?? ""} (${PAYMENT_METHOD_LABEL[s.paymentMethod]})`,
        href: `/sales/${s.id}`,
        debit: ZERO,
        credit: s.paidAmount,
      });
    }
  }
  for (const p of payments) {
    if (p.amount.gt(0)) {
      rows.push({
        date: p.entryDate,
        label: `Payment (${PAYMENT_METHOD_LABEL[p.method]})${p.reference ? ` ${p.reference}` : ""}`,
        href: `/payments/${p.id}`,
        debit: ZERO,
        credit: p.amount,
      });
    }
    if (p.discount.gt(0)) {
      rows.push({
        date: p.entryDate,
        label: `Discount given${p.discountReason ? ` (${p.discountReason})` : ""}`,
        href: `/payments/${p.id}`,
        debit: ZERO,
        credit: p.discount,
      });
    }
  }
  for (const r of returns) {
    // A cash refund hands money back for goods returned: no effect on the due.
    const credit = r.refundType === "CASH_REFUND" ? ZERO : r.total;
    rows.push({
      date: r.entryDate,
      label: `Return ${r.documentNo ?? ""}${r.refundType === "CASH_REFUND" ? " (cash refunded)" : ""}`,
      href: `/returns/${r.id}`,
      debit: ZERO,
      credit,
    });
  }
  return finish(opening, rows);
}

export async function supplierLedger(supplierId: string, opening: Decimal): Promise<LedgerRow[]> {
  const [stockIns, payments] = await Promise.all([
    prisma.stockIn.findMany({
      where: { supplierId, status: "APPROVED" },
      select: { id: true, documentNo: true, supplierRef: true, entryDate: true, subtotal: true, paidAmount: true, discount: true, paymentMethod: true },
    }),
    prisma.payment.findMany({
      where: { supplierId, status: "APPROVED", type: "SUPPLIER_OUT" },
      select: { id: true, entryDate: true, amount: true, method: true, reference: true },
    }),
  ]);
  const rows: Omit<LedgerRow, "balance">[] = [];
  for (const s of stockIns) {
    const ref = `${s.documentNo ?? ""}${s.supplierRef ? ` / ${s.supplierRef}` : ""}`;
    rows.push({ date: s.entryDate, label: `Purchase ${ref}`, href: `/stock-in/${s.id}`, debit: s.subtotal, credit: ZERO });
    if (!s.paidAmount.isZero()) {
      rows.push({
        date: s.entryDate,
        label: `Paid with purchase ${s.documentNo ?? ""} (${PAYMENT_METHOD_LABEL[s.paymentMethod]})`,
        href: `/stock-in/${s.id}`,
        debit: ZERO,
        credit: s.paidAmount,
      });
    }
    if (s.discount.gt(0)) {
      rows.push({ date: s.entryDate, label: `Discount from company on ${s.documentNo ?? "purchase"}`, href: `/stock-in/${s.id}`, debit: ZERO, credit: s.discount, discount: true });
    }
  }
  for (const p of payments) {
    rows.push({
      date: p.entryDate,
      label: `Payment (${PAYMENT_METHOD_LABEL[p.method]})${p.reference ? ` ${p.reference}` : ""}`,
      href: `/payments/${p.id}`,
      debit: ZERO,
      credit: p.amount,
    });
  }
  return finish(opening, rows);
}
