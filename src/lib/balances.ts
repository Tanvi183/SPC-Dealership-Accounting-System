import type { Prisma } from "@prisma/client";
import { ZERO, dec, roundMoney, type Decimal } from "@/lib/money";

/**
 * Point balances used to validate payments and refunds inside a transaction. Only APPROVED rows
 * count. `exclude` leaves out the entry being checked (during approval it is already APPROVED).
 */
type Db = Pick<Prisma.TransactionClient, "sale" | "payment" | "saleReturn" | "customer" | "supplier" | "stockIn">;
const sumOf = (v: Prisma.Decimal | null | undefined) => dec(v ?? 0);

export interface InvoiceBalance {
  total: Decimal;
  /** Value of approved returns against the invoice (any refund type). */
  returned: Decimal;
  /** Paid with the invoice plus approved payments linked to it. */
  paid: Decimal;
  /** Cash handed back through approved cash-refund returns. */
  cashRefunded: Decimal;
  /** What the customer still owes on this invoice (negative = overpaid). */
  due: Decimal;
}

export async function invoiceBalance(
  db: Db,
  saleId: string,
  exclude: { paymentId?: string; returnId?: string } = {}
): Promise<InvoiceBalance | null> {
  const sale = await db.sale.findUnique({ where: { id: saleId }, select: { total: true, paidAmount: true } });
  if (!sale) return null;
  const [payments, returns, refunds] = await Promise.all([
    db.payment.aggregate({
      where: { saleId, status: "APPROVED", ...(exclude.paymentId ? { id: { not: exclude.paymentId } } : {}) },
      _sum: { amount: true },
    }),
    db.saleReturn.aggregate({
      where: { saleId, status: "APPROVED", ...(exclude.returnId ? { id: { not: exclude.returnId } } : {}) },
      _sum: { total: true },
    }),
    db.saleReturn.aggregate({
      where: { saleId, status: "APPROVED", refundType: "CASH_REFUND", ...(exclude.returnId ? { id: { not: exclude.returnId } } : {}) },
      _sum: { refundAmount: true },
    }),
  ]);
  const returned = sumOf(returns._sum.total);
  const paid = sale.paidAmount.plus(sumOf(payments._sum.amount));
  const cashRefunded = sumOf(refunds._sum.refundAmount);
  return { total: sale.total, returned, paid, cashRefunded, due: roundMoney(sale.total.minus(returned).minus(paid.minus(cashRefunded))) };
}

/** Customer due = opening + invoices - paid - non-cash return credits (same rule as finance.ts). */
export async function customerDue(db: Db, customerId: string, excludePaymentId?: string): Promise<Decimal> {
  const [customer, sales, payments, credits] = await Promise.all([
    db.customer.findUnique({ where: { id: customerId }, select: { openingBalance: true } }),
    db.sale.aggregate({ where: { customerId, status: "APPROVED" }, _sum: { total: true, paidAmount: true } }),
    db.payment.aggregate({
      where: { customerId, status: "APPROVED", type: "CUSTOMER_IN", ...(excludePaymentId ? { id: { not: excludePaymentId } } : {}) },
      _sum: { amount: true },
    }),
    db.saleReturn.aggregate({
      where: { customerId, status: "APPROVED", refundType: { in: ["REDUCE_DUE", "CREDIT_NOTE"] } },
      _sum: { total: true },
    }),
  ]);
  return roundMoney(
    (customer?.openingBalance ?? ZERO)
      .plus(sumOf(sales._sum.total))
      .minus(sumOf(sales._sum.paidAmount))
      .minus(sumOf(payments._sum.amount))
      .minus(sumOf(credits._sum.total))
  );
}

/** Supplier payable = opening + approved goods - paid with purchases - supplier payments. */
export async function supplierPayable(db: Db, supplierId: string, excludePaymentId?: string): Promise<Decimal> {
  const [supplier, stockIns, payments] = await Promise.all([
    db.supplier.findUnique({ where: { id: supplierId }, select: { openingBalance: true } }),
    db.stockIn.aggregate({ where: { supplierId, status: "APPROVED" }, _sum: { subtotal: true, paidAmount: true } }),
    db.payment.aggregate({
      where: { supplierId, status: "APPROVED", type: "SUPPLIER_OUT", ...(excludePaymentId ? { id: { not: excludePaymentId } } : {}) },
      _sum: { amount: true },
    }),
  ]);
  return roundMoney(
    (supplier?.openingBalance ?? ZERO)
      .plus(sumOf(stockIns._sum.subtotal))
      .minus(sumOf(stockIns._sum.paidAmount))
      .minus(sumOf(payments._sum.amount))
  );
}

/** Refuses a payment above what is owed (overpaying would silently create a credit). */
export async function assertPaymentFits(
  db: Db,
  p: { id?: string; type: "CUSTOMER_IN" | "SUPPLIER_OUT"; customerId: string | null; supplierId: string | null; saleId: string | null; amount: Decimal },
  fmt: (d: Decimal) => string = (d) => d.toFixed(2)
): Promise<string | null> {
  if (p.type === "CUSTOMER_IN" && p.customerId) {
    const due = await customerDue(db, p.customerId, p.id);
    if (p.amount.gt(due)) {
      return due.gt(0)
        ? `This customer owes ${fmt(due)} in total; the payment of ${fmt(p.amount)} is more than that.`
        : `This customer owes nothing right now (balance ${fmt(due)}).`;
    }
    if (p.saleId) {
      const inv = await invoiceBalance(db, p.saleId, { paymentId: p.id });
      if (inv && p.amount.gt(inv.due)) {
        return `Only ${fmt(inv.due.gt(0) ? inv.due : ZERO)} is still due on this invoice. Record the rest as a general payment.`;
      }
    }
  }
  if (p.type === "SUPPLIER_OUT" && p.supplierId) {
    const payable = await supplierPayable(db, p.supplierId, p.id);
    if (p.amount.gt(payable)) {
      return payable.gt(0)
        ? `You owe this supplier ${fmt(payable)}; the payment of ${fmt(p.amount)} is more than that.`
        : `Nothing is owed to this supplier right now (balance ${fmt(payable)}).`;
    }
  }
  return null;
}

/**
 * A cash refund is only allowed when the invoice is fully paid (after other returns); otherwise the
 * returned value must first reduce what the customer still owes ("Reduce customer due").
 */
export async function cashRefundProblem(db: Db, saleId: string, returnId?: string): Promise<string | null> {
  const inv = await invoiceBalance(db, saleId, { returnId });
  if (!inv) return "Invoice not found.";
  if (inv.due.gt(0)) {
    return `This invoice still has ${inv.due.toFixed(2)} unpaid, so the return cannot be paid out in cash. Choose "Reduce customer due" (or record the customer's payment first).`;
  }
  return null;
}

/** Same rule as `invoiceBalance`, for many approved invoices at once (lists and pickers). */
export async function invoiceDues(
  db: Db,
  sales: Array<{ id: string; total: Prisma.Decimal; paidAmount: Prisma.Decimal }>
): Promise<Map<string, Decimal>> {
  const ids = sales.map((s) => s.id);
  if (ids.length === 0) return new Map();
  const [payments, returns, refunds] = await Promise.all([
    db.payment.groupBy({ by: ["saleId"], where: { saleId: { in: ids }, status: "APPROVED" }, _sum: { amount: true } }),
    db.saleReturn.groupBy({ by: ["saleId"], where: { saleId: { in: ids }, status: "APPROVED" }, _sum: { total: true } }),
    db.saleReturn.groupBy({
      by: ["saleId"],
      where: { saleId: { in: ids }, status: "APPROVED", refundType: "CASH_REFUND" },
      _sum: { refundAmount: true },
    }),
  ]);
  const paid = new Map(payments.map((p) => [p.saleId, sumOf(p._sum.amount)]));
  const ret = new Map(returns.map((r) => [r.saleId, sumOf(r._sum.total)]));
  const ref = new Map(refunds.map((r) => [r.saleId, sumOf(r._sum.refundAmount)]));
  return new Map(
    sales.map((s) => [
      s.id,
      roundMoney(
        s.total
          .minus(ret.get(s.id) ?? ZERO)
          .minus(s.paidAmount.plus(paid.get(s.id) ?? ZERO).minus(ref.get(s.id) ?? ZERO))
      ),
    ])
  );
}
