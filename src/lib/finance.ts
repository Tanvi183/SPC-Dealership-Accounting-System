import { Prisma, type PaymentMethod } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { type Decimal, type DecimalLike, ZERO, dec, roundMoney, sum } from "@/lib/money";

/**
 * Every balance and profit figure is computed from APPROVED rows (docs/BUILD_PLAN.md): nothing is
 * stored, so a figure can always be traced back to the entries behind it. Pending, rejected and
 * cancelled entries never count (a cancelled entry's stock reversal is dated on its own date).
 */

export interface DateRange {
  start?: Date;
  endExclusive?: Date;
}

type Db = Pick<typeof prisma, "$queryRaw" | "sale" | "payment" | "saleReturn" | "stockIn" | "expense" | "partnerTransaction" | "customer" | "supplier" | "partner" | "moneyEntry">;

function rangeWhere(range?: DateRange): { entryDate?: { gte?: Date; lt?: Date } } {
  if (!range?.start && !range?.endExclusive) return {};
  return {
    entryDate: {
      ...(range.start ? { gte: range.start } : {}),
      ...(range.endExclusive ? { lt: range.endExclusive } : {}),
    },
  };
}

function rangeSql(column: string, range?: DateRange): Prisma.Sql {
  const parts: Prisma.Sql[] = [];
  if (range?.start) parts.push(Prisma.sql`${Prisma.raw(column)} >= ${range.start}`);
  if (range?.endExclusive) parts.push(Prisma.sql`${Prisma.raw(column)} < ${range.endExclusive}`);
  return parts.length ? Prisma.sql`AND ${Prisma.join(parts, " AND ")}` : Prisma.empty;
}

const APPROVED = "APPROVED" as const;
const d = (v: DecimalLike | null | undefined) => dec(v ?? 0);

// ---------------------------------------------------------------------------------------------
// Profit and loss
// ---------------------------------------------------------------------------------------------

export interface ProfitAndLoss {
  sales: Decimal;
  invoiceCount: number;
  costOfGoodsSold: Decimal;
  returnsValue: Decimal;
  returnedCost: Decimal;
  netSales: Decimal;
  netCost: Decimal;
  grossProfit: Decimal;
  /** Value of approved stock adjustments: negative = loss (breakage, shortage), positive = gain. Opening stock is not counted. */
  adjustments: Decimal;
  expenses: Decimal;
  /** Discounts forgiven when customers paid their dues (Admin). Reduces profit like an expense. */
  settlementDiscounts: Decimal;
  /** Discounts the company gave on deliveries: not paid and not owed, so a gain. */
  discountsReceived: Decimal;
  netProfit: Decimal;
}

/** Net profit = (sales - returns) - (COGS - returned cost) + adjustments - expenses - settlement discounts + discounts received. */
export function computeProfit(parts: {
  sales: DecimalLike;
  costOfGoodsSold: DecimalLike;
  returnsValue: DecimalLike;
  returnedCost: DecimalLike;
  adjustments: DecimalLike;
  expenses: DecimalLike;
  settlementDiscounts?: DecimalLike;
  discountsReceived?: DecimalLike;
}): Pick<ProfitAndLoss, "netSales" | "netCost" | "grossProfit" | "netProfit"> {
  const netSales = roundMoney(dec(parts.sales).minus(dec(parts.returnsValue)));
  const netCost = roundMoney(dec(parts.costOfGoodsSold).minus(dec(parts.returnedCost)));
  const grossProfit = netSales.minus(netCost);
  const netProfit = roundMoney(grossProfit.plus(dec(parts.adjustments)).minus(dec(parts.expenses)).minus(dec(parts.settlementDiscounts ?? 0)).plus(dec(parts.discountsReceived ?? 0)));
  return { netSales, netCost, grossProfit, netProfit };
}

export async function profitAndLoss(range?: DateRange, db: Db = prisma): Promise<ProfitAndLoss> {
  const [salesAgg, returnsAgg, expensesAgg, discountAgg, receivedAgg, cogsRows, returnedCostRows, adjustmentRows] = await Promise.all([
    db.sale.aggregate({ where: { status: APPROVED, ...rangeWhere(range) }, _sum: { total: true }, _count: true }),
    db.saleReturn.aggregate({ where: { status: APPROVED, ...rangeWhere(range) }, _sum: { total: true } }),
    db.expense.aggregate({ where: { status: APPROVED, ...rangeWhere(range) }, _sum: { amount: true } }),
    db.payment.aggregate({ where: { status: APPROVED, type: "CUSTOMER_IN", ...rangeWhere(range) }, _sum: { discount: true } }),
    db.stockIn.aggregate({ where: { status: APPROVED, ...rangeWhere(range) }, _sum: { discount: true } }),
    db.$queryRaw<Array<{ v: Prisma.Decimal | null }>>`
      SELECT SUM(i."quantity" * COALESCE(i."cost_at_sale", 0)) AS v
      FROM "sale_items" i JOIN "sales" s ON s."id" = i."sale_id"
      WHERE s."status" = 'APPROVED' ${rangeSql('s."entry_date"', range)}`,
    db.$queryRaw<Array<{ v: Prisma.Decimal | null }>>`
      SELECT SUM(i."quantity" * COALESCE(i."unit_cost", 0)) AS v
      FROM "sale_return_items" i JOIN "sale_returns" r ON r."id" = i."return_id"
      WHERE r."status" = 'APPROVED' ${rangeSql('r."entry_date"', range)}`,
    db.$queryRaw<Array<{ v: Prisma.Decimal | null }>>`
      SELECT SUM(i."quantity" * COALESCE(i."unit_cost", 0)) AS v
      FROM "stock_adjustment_items" i JOIN "stock_adjustments" a ON a."id" = i."adjustment_id"
      WHERE a."status" = 'APPROVED' AND a."is_opening" = false ${rangeSql('a."entry_date"', range)}`,
  ]);

  const parts = {
    sales: d(salesAgg._sum.total),
    costOfGoodsSold: roundMoney(d(cogsRows[0]?.v)),
    returnsValue: d(returnsAgg._sum.total),
    returnedCost: roundMoney(d(returnedCostRows[0]?.v)),
    adjustments: roundMoney(d(adjustmentRows[0]?.v)),
    expenses: d(expensesAgg._sum.amount),
    settlementDiscounts: d(discountAgg._sum.discount),
    discountsReceived: d(receivedAgg._sum.discount),
  };
  return { ...parts, invoiceCount: salesAgg._count, ...computeProfit(parts) };
}

// ---------------------------------------------------------------------------------------------
// Customer dues and supplier payables
// ---------------------------------------------------------------------------------------------

export interface CustomerBalance {
  opening: Decimal;
  invoiced: Decimal;
  paid: Decimal;
  credits: Decimal;
  /** Discounts forgiven on payments (clear the due, but are not money received). */
  discounts: Decimal;
  due: Decimal;
}

/** Customer due = opening + approved invoices - paid at sale - payments - return credits - settlement discounts. */
export function computeCustomerDue(p: { opening: DecimalLike; invoiced: DecimalLike; paid: DecimalLike; credits: DecimalLike; discounts?: DecimalLike }): Decimal {
  return roundMoney(dec(p.opening).plus(dec(p.invoiced)).minus(dec(p.paid)).minus(dec(p.credits)).minus(dec(p.discounts ?? 0)));
}

export async function customerBalances(customerIds?: string[], db: Db = prisma): Promise<Map<string, CustomerBalance>> {
  const idFilter = customerIds ? { customerId: { in: customerIds } } : {};
  const [customers, sales, payments, credits] = await Promise.all([
    db.customer.findMany({
      where: customerIds ? { id: { in: customerIds } } : {},
      select: { id: true, openingBalance: true },
    }),
    db.sale.groupBy({ by: ["customerId"], where: { status: APPROVED, ...idFilter }, _sum: { total: true, paidAmount: true } }),
    db.payment.groupBy({
      by: ["customerId"],
      where: { status: APPROVED, type: "CUSTOMER_IN", ...(customerIds ? { customerId: { in: customerIds } } : {}) },
      _sum: { amount: true, discount: true },
    }),
    db.saleReturn.groupBy({
      by: ["customerId"],
      where: { status: APPROVED, refundType: { in: ["REDUCE_DUE", "CREDIT_NOTE"] }, ...idFilter },
      _sum: { total: true },
    }),
  ]);
  const saleBy = new Map(sales.map((s) => [s.customerId, s._sum]));
  const payBy = new Map(payments.map((p) => [p.customerId ?? "", d(p._sum.amount)]));
  const discountBy = new Map(payments.map((p) => [p.customerId ?? "", d(p._sum.discount)]));
  const creditBy = new Map(credits.map((c) => [c.customerId, d(c._sum.total)]));

  const out = new Map<string, CustomerBalance>();
  for (const c of customers) {
    const s = saleBy.get(c.id);
    const invoiced = d(s?.total);
    const paid = d(s?.paidAmount).plus(payBy.get(c.id) ?? ZERO);
    const creditsTotal = creditBy.get(c.id) ?? ZERO;
    const discounts = discountBy.get(c.id) ?? ZERO;
    out.set(c.id, {
      opening: c.openingBalance,
      invoiced,
      paid,
      credits: creditsTotal,
      discounts,
      due: computeCustomerDue({ opening: c.openingBalance, invoiced, paid, credits: creditsTotal, discounts }),
    });
  }
  return out;
}

export interface SupplierBalance {
  opening: Decimal;
  purchased: Decimal;
  paid: Decimal;
  /** Discounts the company gave on deliveries. */
  discounts: Decimal;
  payable: Decimal;
}

/** Supplier payable = opening + approved stock-in goods value - paid with purchase - payments. */
export async function supplierBalances(supplierIds?: string[], db: Db = prisma): Promise<Map<string, SupplierBalance>> {
  const idFilter = supplierIds ? { supplierId: { in: supplierIds } } : {};
  const [suppliers, stockIns, payments] = await Promise.all([
    db.supplier.findMany({ where: supplierIds ? { id: { in: supplierIds } } : {}, select: { id: true, openingBalance: true } }),
    db.stockIn.groupBy({ by: ["supplierId"], where: { status: APPROVED, ...idFilter }, _sum: { subtotal: true, paidAmount: true, discount: true } }),
    db.payment.groupBy({
      by: ["supplierId"],
      where: { status: APPROVED, type: "SUPPLIER_OUT", ...(supplierIds ? { supplierId: { in: supplierIds } } : {}) },
      _sum: { amount: true },
    }),
  ]);
  const inBy = new Map(stockIns.map((s) => [s.supplierId, s._sum]));
  const payBy = new Map(payments.map((p) => [p.supplierId ?? "", d(p._sum.amount)]));
  const out = new Map<string, SupplierBalance>();
  for (const s of suppliers) {
    const agg = inBy.get(s.id);
    const purchased = d(agg?.subtotal);
    const paid = d(agg?.paidAmount).plus(payBy.get(s.id) ?? ZERO);
    const discounts = d(agg?.discount);
    out.set(s.id, {
      opening: s.openingBalance,
      purchased,
      paid,
      discounts,
      payable: roundMoney(s.openingBalance.plus(purchased).minus(paid).minus(discounts)),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Cash / bank / mobile balances
// ---------------------------------------------------------------------------------------------

export type CashBalances = Record<PaymentMethod, { inflow: Decimal; outflow: Decimal; balance: Decimal }>;

/**
 * Money in: payments with sales, customer payments, partner capital.
 * Money out: paid with purchases + transport, supplier payments, expenses, cash refunds,
 * partner withdrawals and dividends. Grouped by method (cash, bank, mobile banking).
 */
export async function cashBalances(range?: DateRange, db: Db = prisma): Promise<CashBalances> {
  const w = { status: APPROVED, ...rangeWhere(range) };
  const [sales, custPay, suppPay, stockIns, expenses, refunds, partnerTx, moneyIn, moneyOut] = await Promise.all([
    db.sale.groupBy({ by: ["paymentMethod"], where: w, _sum: { paidAmount: true } }),
    db.payment.groupBy({ by: ["method"], where: { ...w, type: "CUSTOMER_IN" }, _sum: { amount: true } }),
    db.payment.groupBy({ by: ["method"], where: { ...w, type: "SUPPLIER_OUT" }, _sum: { amount: true } }),
    db.stockIn.groupBy({ by: ["paymentMethod"], where: w, _sum: { paidAmount: true, transportCost: true } }),
    db.expense.groupBy({ by: ["method"], where: w, _sum: { amount: true } }),
    db.saleReturn.groupBy({ by: ["paymentMethod"], where: { ...w, refundType: "CASH_REFUND" }, _sum: { refundAmount: true } }),
    db.partnerTransaction.groupBy({ by: ["method", "type"], where: w, _sum: { amount: true } }),
    // Money book (investments and transfers) has no approval step.
    db.moneyEntry.groupBy({ by: ["toMethod"], where: rangeWhere(range), _sum: { amount: true } }),
    db.moneyEntry.groupBy({ by: ["fromMethod"], where: { ...rangeWhere(range), type: { in: ["TRANSFER", "WITHDRAWAL"] } }, _sum: { amount: true } }),
  ]);

  const result = {} as CashBalances;
  for (const m of ["CASH", "BANK", "MOBILE"] as const) {
    const inflow = sum([
      d(sales.find((s) => s.paymentMethod === m)?._sum.paidAmount),
      d(custPay.find((p) => p.method === m)?._sum.amount),
      d(partnerTx.find((p) => p.method === m && p.type === "CAPITAL_IN")?._sum.amount),
      d(moneyIn.find((e) => e.toMethod === m)?._sum.amount),
    ]);
    const stockIn = stockIns.find((s) => s.paymentMethod === m)?._sum;
    const outflow = sum([
      d(stockIn?.paidAmount),
      d(stockIn?.transportCost),
      d(suppPay.find((p) => p.method === m)?._sum.amount),
      d(expenses.find((e) => e.method === m)?._sum.amount),
      d(refunds.find((r) => r.paymentMethod === m)?._sum.refundAmount),
      ...partnerTx.filter((p) => p.method === m && p.type !== "CAPITAL_IN").map((p) => d(p._sum.amount)),
      d(moneyOut.find((e) => e.fromMethod === m)?._sum.amount),
    ]);
    result[m] = { inflow, outflow, balance: roundMoney(inflow.minus(outflow)) };
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Stock value
// ---------------------------------------------------------------------------------------------

export interface StockValueRow {
  variantId: string;
  bucket: "SELLABLE" | "DAMAGED";
  quantity: Decimal;
  value: Decimal;
}

/** Pieces and value (Σ qty x unit cost) per variant and bucket, from the ledger. */
export async function stockValues(db: Pick<typeof prisma, "$queryRaw"> = prisma): Promise<StockValueRow[]> {
  const rows = await db.$queryRaw<
    Array<{ variant_id: string; bucket: "SELLABLE" | "DAMAGED"; qty: Prisma.Decimal | null; value: Prisma.Decimal | null }>
  >`
    SELECT "variant_id", "bucket", SUM("quantity") AS qty, SUM("quantity" * "unit_cost") AS value
    FROM "stock_movements"
    GROUP BY "variant_id", "bucket"`;
  return rows.map((r) => ({
    variantId: r.variant_id,
    bucket: r.bucket,
    quantity: d(r.qty),
    value: roundMoney(d(r.value)),
  }));
}

// ---------------------------------------------------------------------------------------------
// Partners
// ---------------------------------------------------------------------------------------------

export interface PartnerStatement {
  partnerId: string;
  name: string;
  sharePercent: Decimal;
  openingCapital: Decimal;
  capitalIn: Decimal;
  profitShare: Decimal;
  withdrawals: Decimal;
  dividends: Decimal;
  /** Opening capital + capital in + profit share - withdrawals - dividends. */
  balance: Decimal;
}

/** Profit share = net profit x share % (System Design 4.9); parts add up exactly to the profit. */
export function splitProfit(netProfit: DecimalLike, sharePercents: DecimalLike[]): Decimal[] {
  const total = sum(sharePercents);
  if (total.isZero()) return sharePercents.map(() => ZERO);
  // Shares below 100% leave the rest unallocated: allocate the partners' portion only.
  const allocated = roundMoney(dec(netProfit).times(total).div(100));
  const parts = allocateProportionallySafe(allocated, sharePercents);
  return parts;
}

function allocateProportionallySafe(total: Decimal, weights: DecimalLike[]): Decimal[] {
  const w = weights.map(dec);
  const ws = sum(w);
  const exact = w.map((x) => total.times(x).div(ws));
  const rounded = exact.map((x) => roundMoney(x));
  const diff = total.minus(sum(rounded));
  if (!diff.isZero() && rounded.length > 0) {
    // Give the rounding difference to the largest share.
    let idx = 0;
    w.forEach((x, i) => {
      if (x.gt(w[idx]!)) idx = i;
    });
    rounded[idx] = rounded[idx]!.plus(diff);
  }
  return rounded;
}

export async function partnerStatements(range?: DateRange, db: Db = prisma): Promise<{ netProfit: Decimal; partners: PartnerStatement[] }> {
  const [partners, pl, txns] = await Promise.all([
    db.partner.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" } }),
    profitAndLoss(range, db),
    db.partnerTransaction.groupBy({
      by: ["partnerId", "type"],
      where: { status: APPROVED, ...rangeWhere(range) },
      _sum: { amount: true },
    }),
  ]);
  const shares = splitProfit(pl.netProfit, partners.map((p) => p.sharePercent));
  const amount = (partnerId: string, type: string) => d(txns.find((t) => t.partnerId === partnerId && t.type === type)?._sum.amount);
  return {
    netProfit: pl.netProfit,
    partners: partners.map((p, i) => {
      const capitalIn = amount(p.id, "CAPITAL_IN");
      const withdrawals = amount(p.id, "WITHDRAWAL");
      const dividends = amount(p.id, "DIVIDEND");
      const opening = range?.start ? ZERO : p.openingCapital;
      return {
        partnerId: p.id,
        name: p.name,
        sharePercent: p.sharePercent,
        openingCapital: opening,
        capitalIn,
        profitShare: shares[i]!,
        withdrawals,
        dividends,
        balance: roundMoney(opening.plus(capitalIn).plus(shares[i]!).minus(withdrawals).minus(dividends)),
      };
    }),
  };
}
