import type { Prisma } from "@prisma/client";
import { Decimal, ZERO, dec, roundMoney } from "@/lib/money";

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
  /** Account payments (not tied to an invoice) applied here, oldest invoice first. */
  allocated: Decimal;
  /** What the customer still owes on this invoice (negative = overpaid). */
  due: Decimal;
}

// ---------------------------------------------------------------------------------------------
// Oldest invoice first: a payment not tied to an invoice settles the opening balance, then the
// oldest unpaid invoices. Per-invoice dues then add up to the customer's total due.
// ---------------------------------------------------------------------------------------------

export interface FifoInput {
  /** Customer opening balance: positive = owed from before, negative = credit. */
  opening: Decimal;
  /** Approved account payments not linked to an invoice. */
  unlinked: Decimal;
  /** Approved invoices, oldest first, with what is due on each on its own (may be negative). */
  invoices: Array<{ id: string; own: Decimal }>;
}

/** Pure allocation: how much of the account money lands on each invoice. */
export function allocateOldestFirst(input: FifoInput): { applied: Map<string, Decimal>; openingDue: Decimal; credit: Decimal } {
  // Money available: account payments, an opening credit, and anything over-settled on an invoice.
  let pool = input.unlinked.plus(input.opening.lt(0) ? input.opening.neg() : ZERO);
  for (const inv of input.invoices) if (inv.own.lt(0)) pool = pool.plus(inv.own.neg());
  // The opening balance is the oldest debt.
  let openingDue = input.opening.gt(0) ? input.opening : ZERO;
  const toOpening = Decimal.min(pool, openingDue);
  openingDue = openingDue.minus(toOpening);
  pool = pool.minus(toOpening);
  const applied = new Map<string, Decimal>();
  for (const inv of input.invoices) {
    const need = inv.own.gt(0) ? inv.own : ZERO;
    const take = Decimal.min(pool, need);
    applied.set(inv.id, roundMoney(take));
    pool = pool.minus(take);
  }
  return { applied, openingDue: roundMoney(openingDue), credit: roundMoney(pool) };
}

type Exclude = { paymentId?: string; returnId?: string };

/** Own due and allocated account money for every approved invoice of these customers. */
async function invoiceAllocations(
  db: Db,
  customerIds: string[],
  exclude: Exclude = {}
): Promise<Map<string, { own: Decimal; allocated: Decimal }>> {
  const out = new Map<string, { own: Decimal; allocated: Decimal }>();
  if (customerIds.length === 0) return out;
  const notPayment = exclude.paymentId ? { id: { not: exclude.paymentId } } : {};
  const notReturn = exclude.returnId ? { id: { not: exclude.returnId } } : {};
  const inCustomers = { customerId: { in: customerIds } };
  const [customers, sales, linked, unlinked, returns, refunds] = await Promise.all([
    db.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, openingBalance: true } }),
    db.sale.findMany({
      where: { ...inCustomers, status: "APPROVED" },
      orderBy: [{ entryDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: { id: true, customerId: true, total: true, paidAmount: true },
    }),
    db.payment.groupBy({
      by: ["saleId"],
      where: { ...inCustomers, ...notPayment, status: "APPROVED", type: "CUSTOMER_IN", saleId: { not: null } },
      _sum: { amount: true, discount: true },
    }),
    db.payment.groupBy({
      by: ["customerId"],
      where: { ...inCustomers, ...notPayment, status: "APPROVED", type: "CUSTOMER_IN", saleId: null },
      _sum: { amount: true, discount: true },
    }),
    db.saleReturn.groupBy({ by: ["saleId"], where: { ...inCustomers, ...notReturn, status: "APPROVED" }, _sum: { total: true } }),
    db.saleReturn.groupBy({
      by: ["saleId"],
      where: { ...inCustomers, ...notReturn, status: "APPROVED", refundType: "CASH_REFUND" },
      _sum: { refundAmount: true },
    }),
  ]);
  // A settlement discount clears the due exactly like cash does (it just is not money in).
  const paidLinked = new Map(linked.map((p) => [p.saleId, sumOf(p._sum.amount).plus(sumOf(p._sum.discount))]));
  const paidAccount = new Map(unlinked.map((p) => [p.customerId, sumOf(p._sum.amount).plus(sumOf(p._sum.discount))]));
  const ret = new Map(returns.map((r) => [r.saleId, sumOf(r._sum.total)]));
  const ref = new Map(refunds.map((r) => [r.saleId, sumOf(r._sum.refundAmount)]));
  for (const c of customers) {
    const invoices = sales
      .filter((s) => s.customerId === c.id)
      .map((s) => ({
        id: s.id,
        own: roundMoney(
          s.total
            .minus(ret.get(s.id) ?? ZERO)
            .minus(s.paidAmount.plus(paidLinked.get(s.id) ?? ZERO).minus(ref.get(s.id) ?? ZERO))
        ),
      }));
    const { applied } = allocateOldestFirst({ opening: c.openingBalance, unlinked: paidAccount.get(c.id) ?? ZERO, invoices });
    for (const inv of invoices) out.set(inv.id, { own: inv.own, allocated: applied.get(inv.id) ?? ZERO });
  }
  return out;
}

export async function invoiceBalance(
  db: Db,
  saleId: string,
  exclude: { paymentId?: string; returnId?: string } = {}
): Promise<InvoiceBalance | null> {
  const sale = await db.sale.findUnique({ where: { id: saleId }, select: { total: true, paidAmount: true, customerId: true, status: true } });
  if (!sale) return null;
  const [payments, returns, refunds] = await Promise.all([
    db.payment.aggregate({
      where: { saleId, status: "APPROVED", ...(exclude.paymentId ? { id: { not: exclude.paymentId } } : {}) },
      _sum: { amount: true, discount: true },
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
  const paid = sale.paidAmount.plus(sumOf(payments._sum.amount)).plus(sumOf(payments._sum.discount));
  const cashRefunded = sumOf(refunds._sum.refundAmount);
  const own = roundMoney(sale.total.minus(returned).minus(paid.minus(cashRefunded)));
  // Only an approved invoice takes a share of the customer's account payments.
  const allocated =
    sale.status === "APPROVED" && sale.customerId
      ? ((await invoiceAllocations(db, [sale.customerId], exclude)).get(saleId)?.allocated ?? ZERO)
      : ZERO;
  return { total: sale.total, returned, paid, cashRefunded, allocated, due: roundMoney(own.minus(allocated)) };
}

/** Customer due = opening + invoices - paid - non-cash return credits (same rule as finance.ts). */
export async function customerDue(db: Db, customerId: string, excludePaymentId?: string): Promise<Decimal> {
  const [customer, sales, payments, credits] = await Promise.all([
    db.customer.findUnique({ where: { id: customerId }, select: { openingBalance: true } }),
    db.sale.aggregate({ where: { customerId, status: "APPROVED" }, _sum: { total: true, paidAmount: true } }),
    db.payment.aggregate({
      where: { customerId, status: "APPROVED", type: "CUSTOMER_IN", ...(excludePaymentId ? { id: { not: excludePaymentId } } : {}) },
      _sum: { amount: true, discount: true },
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
      .minus(sumOf(payments._sum.discount))
      .minus(sumOf(credits._sum.total))
  );
}

/** Supplier payable = opening + approved goods - paid with purchases - supplier payments. */
export async function supplierPayable(db: Db, supplierId: string, excludePaymentId?: string): Promise<Decimal> {
  const [supplier, stockIns, payments] = await Promise.all([
    db.supplier.findUnique({ where: { id: supplierId }, select: { openingBalance: true } }),
    db.stockIn.aggregate({ where: { supplierId, status: "APPROVED" }, _sum: { subtotal: true, paidAmount: true, discount: true } }),
    db.payment.aggregate({
      where: { supplierId, status: "APPROVED", type: "SUPPLIER_OUT", ...(excludePaymentId ? { id: { not: excludePaymentId } } : {}) },
      _sum: { amount: true },
    }),
  ]);
  return roundMoney(
    (supplier?.openingBalance ?? ZERO)
      .plus(sumOf(stockIns._sum.subtotal))
      .minus(sumOf(stockIns._sum.paidAmount))
      .minus(sumOf(stockIns._sum.discount))
      .minus(sumOf(payments._sum.amount))
  );
}

/**
 * Refuses a customer payment above what is owed (overpaying would silently create a credit).
 * Paying the company more than is owed is allowed: it is an advance, used up by later deliveries.
 */
export async function assertPaymentFits(
  db: Db,
  p: { id?: string; type: "CUSTOMER_IN" | "SUPPLIER_OUT"; customerId: string | null; supplierId: string | null; saleId: string | null; amount: Decimal; discount?: Decimal },
  fmt: (d: Decimal) => string = (d) => d.toFixed(2)
): Promise<string | null> {
  if (p.type === "CUSTOMER_IN" && p.customerId) {
    // Cash received plus any discount forgiven: together they must not exceed what is owed.
    const settled = p.amount.plus(p.discount ?? ZERO);
    const due = await customerDue(db, p.customerId, p.id);
    if (settled.gt(due)) {
      return due.gt(0)
        ? `This customer owes ${fmt(due)} in total; ${fmt(settled)} (payment plus discount) is more than that.`
        : `This customer owes nothing right now (balance ${fmt(due)}).`;
    }
    if (p.saleId) {
      const inv = await invoiceBalance(db, p.saleId, { paymentId: p.id });
      if (inv && settled.gt(inv.due)) {
        return `Only ${fmt(inv.due.gt(0) ? inv.due : ZERO)} is still due on this invoice. Record the rest as a general payment.`;
      }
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

/** Same rule as `invoiceBalance` (oldest invoice first), for many approved invoices at once. */
export async function invoiceDues(db: Db, sales: Array<{ id: string }>): Promise<Map<string, Decimal>> {
  const ids = sales.map((s) => s.id);
  if (ids.length === 0) return new Map();
  const owners = await db.sale.findMany({ where: { id: { in: ids } }, select: { customerId: true }, distinct: ["customerId"] });
  const alloc = await invoiceAllocations(db, owners.map((o) => o.customerId));
  return new Map(
    ids.map((id) => {
      const a = alloc.get(id);
      return [id, a ? roundMoney(a.own.minus(a.allocated)) : ZERO];
    })
  );
}

/**
 * What settled an invoice, for the printed copy: cash paid (at sale, later and from account
 * payments, less cash refunds), the discount the Admin gave when the customer paid, and what is still due.
 */
export async function invoiceSettlement(
  db: Db,
  saleId: string
): Promise<{ paid: Decimal; paymentDiscount: Decimal; due: Decimal; paidLater: boolean } | null> {
  const [balance, payments] = await Promise.all([
    invoiceBalance(db, saleId),
    db.payment.aggregate({ where: { saleId, status: "APPROVED" }, _sum: { amount: true, discount: true } }),
  ]);
  if (!balance) return null;
  const paymentDiscount = sumOf(payments._sum.discount);
  const paid = roundMoney(balance.paid.minus(paymentDiscount).minus(balance.cashRefunded).plus(balance.allocated));
  const paidLater = sumOf(payments._sum.amount).gt(0) || balance.allocated.gt(0) || balance.cashRefunded.gt(0);
  return { paid, paymentDiscount, due: Decimal.max(balance.due, ZERO), paidLater };
}
