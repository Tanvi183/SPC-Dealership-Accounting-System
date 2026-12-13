import { formatLowStockLevel } from "@/lib/ledger";
import { buyerLabel } from "@/lib/walk-in";
import { RETAIL_SALES } from "@/lib/features";
import type { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { ZERO, dec, sum } from "@/lib/money";
import { toBusinessDateKey } from "@/lib/business-time";
import { getBusinessTimeZone } from "@/lib/settings";
import { PARTNERS_PAGE } from "@/lib/features";
import { cashBalances, customerBalances, partnerStatements, profitAndLoss, stockValues, supplierBalances, type DateRange } from "@/lib/finance";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { invoiceDues } from "@/lib/balances";

/**
 * Report tables (System Design 4.11). One definition feeds both the on-screen report and the
 * Excel export, so the two can never disagree. Only APPROVED entries count.
 * Managers get the limited set (no cost, profit, payables or cash); Admin and Shareholders all.
 */

export type ColumnKind = "text" | "money" | "number";
export interface ReportColumn {
  label: string;
  kind: ColumnKind;
}
export type ReportCell = string | number | null;
export interface ReportTable {
  key: ReportKey;
  title: string;
  columns: ReportColumn[];
  rows: ReportCell[][];
  totals?: ReportCell[];
}

export const REPORTS = {
  "profit-loss": { title: "Profit & loss", full: true },
  sales: { title: "Sales (invoices)", full: false },
  "sales-by-product": { title: "Sales by product", full: false },
  stock: { title: "Stock", full: false },
  "customer-dues": { title: "Customer dues", full: false },
  "supplier-payables": { title: "Payable to company", full: true },
  expenses: { title: "Expenses by category", full: false },
  payments: { title: "Payments", full: false },
  cash: { title: "Cash, bank & mobile", full: true },
  returns: { title: "Returns (good vs damaged)", full: false },
  "stock-in": { title: "Stock-in by supplier & batch", full: true },
  "partner-statement": { title: "Partner statement", full: true },
  "stock-ledger": { title: "Stock ledger (movements)", full: false },
} as const;
export type ReportKey = keyof typeof REPORTS;

export function isReportKey(k: string): k is ReportKey {
  return Object.prototype.hasOwnProperty.call(REPORTS, k);
}

export function reportsFor(role: Role): ReportKey[] {
  const full = hasPermission(role, "reports:export_full");
  const limited = hasPermission(role, "reports:export_limited");
  return (Object.keys(REPORTS) as ReportKey[])
    .filter((k) => PARTNERS_PAGE || k !== "partner-statement")
    .filter((k) => (REPORTS[k].full ? full : full || limited));
}

const n = (v: { toNumber(): number } | null | undefined) => (v ? Number(v.toNumber().toFixed(2)) : 0);
const money = (label: string): ReportColumn => ({ label, kind: "money" });
const text = (label: string): ReportColumn => ({ label, kind: "text" });
const num = (label: string): ReportColumn => ({ label, kind: "number" });

function rangeWhere(range?: DateRange) {
  return range ? { entryDate: { gte: range.start, lt: range.endExclusive } } : {};
}

export async function buildReport(key: ReportKey, range: DateRange | undefined, role: Role): Promise<ReportTable> {
  const full = hasPermission(role, "reports:export_full");
  const tz = await getBusinessTimeZone();
  const day = (d: Date) => toBusinessDateKey(d, tz);
  const approved = { status: "APPROVED" as const, ...rangeWhere(range) };
  const title = REPORTS[key].title;

  switch (key) {
    case "profit-loss": {
      const pl = await profitAndLoss(range);
      return {
        key,
        title,
        columns: [text("Line"), money("Amount")],
        rows: [
          ["Sales", n(pl.sales)],
          ["Less: returns", -n(pl.returnsValue)],
          ["Net sales", n(pl.netSales)],
          ["Cost of goods sold", -n(pl.costOfGoodsSold)],
          ["Add back: cost of returned goods", n(pl.returnedCost)],
          ["Gross profit", n(pl.grossProfit)],
          ["Stock adjustments (gain / loss)", n(pl.adjustments)],
          ["Expenses", -n(pl.expenses)],
          ["Discounts given on payments", -n(pl.settlementDiscounts)],
          ["Discounts received from the company", n(pl.discountsReceived)],
          ["Net profit", n(pl.netProfit)],
        ],
      };
    }
    case "sales": {
      const rows = await prisma.sale.findMany({
        where: approved,
        orderBy: { entryDate: "asc" },
        include: { customer: { select: { name: true, isWalkIn: true } } },
      });
      // Due now: after later payments (oldest invoice first) and returns.
      const ids = rows.map((s) => s.id);
      const [dues, returned, payDisc] = await Promise.all([
        invoiceDues(prisma, rows),
        prisma.saleReturn.groupBy({ by: ["saleId"], where: { status: "APPROVED", saleId: { in: ids } }, _sum: { total: true } }),
        prisma.payment.groupBy({ by: ["saleId"], where: { status: "APPROVED", type: "CUSTOMER_IN", saleId: { in: ids } }, _sum: { discount: true } }),
      ]);
      // Returns and discounts given when paying come off each invoice, as on the Sales page.
      const returnedOf = new Map(returned.map((g) => [g.saleId, g._sum.total ?? ZERO]));
      const discOf = new Map(payDisc.map((g) => [g.saleId, g._sum.discount ?? ZERO]));
      const ret = (id: string) => returnedOf.get(id) ?? ZERO;
      const pd = (id: string) => discOf.get(id) ?? ZERO;
      const net = (s: (typeof rows)[number]) => s.total.minus(ret(s.id)).minus(pd(s.id));
      const dueNow = (id: string) => {
        const d = dues.get(id) ?? ZERO;
        return d.gt(0) ? d : ZERO;
      };
      return {
        key,
        title,
        columns: [
          text("Date"),
          text("Invoice"),
          text("Customer"),
          money("Subtotal"),
          money("Discount"),
          money("Total"),
          money("Returned"),
          money("Discount on payment"),
          money("Net total"),
          money("Paid at sale"),
          money("Due now"),
          text("Method"),
        ],
        rows: rows.map((s) => [
          day(s.entryDate),
          s.invoiceNo,
          s.customer.isWalkIn ? `${buyerLabel(s)}${RETAIL_SALES ? " (retail)" : ""}` : s.customer.name,
          n(s.subtotal),
          n(s.discount),
          n(s.total),
          n(ret(s.id)),
          n(pd(s.id)),
          n(net(s)),
          n(s.paidAmount),
          n(dueNow(s.id)),
          PAYMENT_METHOD_LABEL[s.paymentMethod],
        ]),
        totals: [
          "Total",
          `${rows.length} invoices`,
          null,
          n(sum(rows.map((s) => s.subtotal))),
          n(sum(rows.map((s) => s.discount))),
          n(sum(rows.map((s) => s.total))),
          n(sum(rows.map((s) => ret(s.id)))),
          n(sum(rows.map((s) => pd(s.id)))),
          n(sum(rows.map(net))),
          n(sum(rows.map((s) => s.paidAmount))),
          n(sum(rows.map((s) => dueNow(s.id)))),
          null,
        ],
      };
    }
    case "sales-by-product": {
      const items = await prisma.saleItem.findMany({
        where: { sale: approved },
        select: { variantId: true, quantity: true, lineTotal: true, costAtSale: true, unitsPerBox: true, variant: { select: { sku: true, product: { select: { name: true } } } } },
      });
      const by = new Map<string, { sku: string; name: string; pcs: ReturnType<typeof dec>; boxes: ReturnType<typeof dec>; value: ReturnType<typeof dec>; cost: ReturnType<typeof dec> }>();
      for (const i of items) {
        const cur = by.get(i.variantId) ?? { sku: i.variant.sku, name: i.variant.product.name, pcs: ZERO, boxes: ZERO, value: ZERO, cost: ZERO };
        cur.pcs = cur.pcs.plus(i.quantity);
        cur.boxes = cur.boxes.plus(i.unitsPerBox.isZero() ? 0 : i.quantity.div(i.unitsPerBox));
        cur.value = cur.value.plus(i.lineTotal);
        cur.cost = cur.cost.plus(i.quantity.times(i.costAtSale ?? 0));
        by.set(i.variantId, cur);
      }
      // Goods returned from these invoices come off what was sold.
      const backs = await prisma.saleReturnItem.findMany({
        where: { saleReturn: { status: "APPROVED", sale: approved } },
        select: { variantId: true, quantity: true, lineTotal: true, saleItem: { select: { costAtSale: true, unitsPerBox: true } } },
      });
      for (const b of backs) {
        const cur = by.get(b.variantId);
        if (!cur) continue;
        cur.pcs = cur.pcs.minus(b.quantity);
        cur.boxes = cur.boxes.minus(b.saleItem.unitsPerBox.isZero() ? 0 : b.quantity.div(b.saleItem.unitsPerBox));
        cur.value = cur.value.minus(b.lineTotal);
        cur.cost = cur.cost.minus(b.quantity.times(b.saleItem.costAtSale ?? 0));
      }
      const list = [...by.values()].filter((r) => r.pcs.gt(0)).sort((a, b) => b.value.cmp(a.value));
      return {
        key,
        title,
        columns: [text("SKU"), text("Product"), num("Pieces"), num("Boxes"), money("Sales value"), ...(full ? [money("Cost"), money("Gross profit")] : [])],
        rows: list.map((r) => [
          r.sku,
          r.name,
          r.pcs.toNumber(),
          Number(r.boxes.toFixed(2)),
          n(r.value),
          ...(full ? [n(r.cost), n(r.value.minus(r.cost))] : []),
        ]),
        totals: [
          "Total",
          null,
          sum(list.map((r) => r.pcs)).toNumber(),
          null,
          n(sum(list.map((r) => r.value))),
          ...(full ? [n(sum(list.map((r) => r.cost))), n(sum(list.map((r) => r.value.minus(r.cost))))] : []),
        ],
      };
    }
    case "stock": {
      const [variants, values] = await Promise.all([
        prisma.variant.findMany({
          where: { deletedAt: null },
          orderBy: { sku: "asc" },
          select: { id: true, sku: true, unitsPerBox: true, sqftPerBox: true, lowStockLevel: true, product: { select: { name: true, category: { select: { name: true } } } } },
        }),
        stockValues(),
      ]);
      const v = new Map(values.map((r) => [`${r.variantId}|${r.bucket}`, r]));
      const rows = variants.map((x) => {
        const s = v.get(`${x.id}|SELLABLE`);
        const d = v.get(`${x.id}|DAMAGED`);
        const pcs = s?.quantity ?? ZERO;
        return [
          x.sku,
          x.product.name,
          x.product.category.name,
          x.unitsPerBox.toNumber(),
          pcs.toNumber(),
          (d?.quantity ?? ZERO).toNumber(),
          formatLowStockLevel(x),
          ...(full ? [n(s?.value), n(d?.value)] : []),
        ] as ReportCell[];
      });
      return {
        key,
        title,
        columns: [text("SKU"), text("Product"), text("Category"), num("Pcs / box"), num("Sellable pcs"), num("Damaged pcs"), text("Low level"), ...(full ? [money("Sellable value"), money("Damaged value")] : [])],
        rows,
        totals: full
          ? ["Total", null, null, null, null, null, null, n(sum(values.filter((r) => r.bucket === "SELLABLE").map((r) => r.value))), n(sum(values.filter((r) => r.bucket === "DAMAGED").map((r) => r.value)))]
          : undefined,
      };
    }
    case "customer-dues": {
      const [customers, bal] = await Promise.all([
        prisma.customer.findMany({ where: { deletedAt: null, isWalkIn: false }, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true } }),
        customerBalances(),
      ]);
      const rows = customers.map((c) => ({ c, b: bal.get(c.id) })).filter((r) => r.b && !r.b.due.isZero());
      return {
        key,
        title: `${title} (as of today)`,
        columns: [text("Customer"), text("Phone"), money("Opening"), money("Invoiced"), money("Paid"), money("Returns credited"), money("Due")],
        rows: rows.map(({ c, b }) => [c.name, c.phone, n(b!.opening), n(b!.invoiced), n(b!.paid), n(b!.credits), n(b!.due)]),
        totals: ["Total", null, null, null, null, null, n(sum(rows.map((r) => r.b!.due)))],
      };
    }
    case "supplier-payables": {
      const [suppliers, bal] = await Promise.all([
        prisma.supplier.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true } }),
        supplierBalances(),
      ]);
      const rows = suppliers.map((s) => ({ s, b: bal.get(s.id) })).filter((r) => r.b && !r.b.payable.isZero());
      return {
        key,
        title: `${title} (as of today)`,
        columns: [text("Supplier"), text("Phone"), money("Opening"), money("Purchased"), money("Paid"), money("Payable")],
        rows: rows.map(({ s, b }) => [s.name, s.phone, n(b!.opening), n(b!.purchased), n(b!.paid), n(b!.payable)]),
        totals: ["Total", null, null, null, null, n(sum(rows.map((r) => r.b!.payable)))],
      };
    }
    case "expenses": {
      const [groups, cats] = await Promise.all([
        prisma.expense.groupBy({ by: ["categoryId"], where: approved, _sum: { amount: true }, _count: true }),
        prisma.expenseCategory.findMany({ select: { id: true, name: true } }),
      ]);
      const name = new Map(cats.map((c) => [c.id, c.name]));
      const sorted = groups.sort((a, b) => dec(b._sum.amount ?? 0).cmp(dec(a._sum.amount ?? 0)));
      return {
        key,
        title,
        columns: [text("Category"), num("Entries"), money("Amount")],
        rows: sorted.map((g) => [name.get(g.categoryId) ?? "?", g._count, n(g._sum.amount)]),
        totals: ["Total", sorted.reduce((a, g) => a + g._count, 0), n(sum(sorted.map((g) => dec(g._sum.amount ?? 0))))],
      };
    }
    case "payments": {
      const rows = await prisma.payment.findMany({
        where: approved,
        orderBy: { entryDate: "asc" },
        include: { customer: { select: { name: true } }, supplier: { select: { name: true } }, sale: { select: { invoiceNo: true } } },
      });
      const visible = full ? rows : rows.filter((r) => r.type === "CUSTOMER_IN");
      return {
        key,
        title,
        columns: [text("Date"), text("Type"), text("Party"), text("Invoice"), text("Method"), text("Reference"), money("Amount"), money("Discount given")],
        rows: visible.map((p) => [
          day(p.entryDate),
          p.type === "CUSTOMER_IN" ? "From customer" : "To supplier",
          p.customer?.name ?? p.supplier?.name ?? "",
          p.sale?.invoiceNo ?? "",
          PAYMENT_METHOD_LABEL[p.method],
          p.reference ?? "",
          n(p.amount),
          n(p.discount),
        ]),
      };
    }
    case "cash": {
      const cash = await cashBalances(range);
      const methods = ["CASH", "BANK", "MOBILE"] as const;
      return {
        key,
        title,
        columns: [text("Method"), money("Money in"), money("Money out"), money("Net")],
        rows: methods.map((m) => [PAYMENT_METHOD_LABEL[m], n(cash[m].inflow), n(cash[m].outflow), n(cash[m].balance)]),
        totals: [
          "Total",
          n(sum(methods.map((m) => cash[m].inflow))),
          n(sum(methods.map((m) => cash[m].outflow))),
          n(sum(methods.map((m) => cash[m].balance))),
        ],
      };
    }
    case "returns": {
      const items = await prisma.saleReturnItem.findMany({
        where: { saleReturn: approved },
        orderBy: { saleReturn: { entryDate: "asc" } },
        select: {
          batch: true,
          condition: true,
          quantity: true,
          lineTotal: true,
          saleReturn: { select: { entryDate: true, documentNo: true, reason: true, sale: { select: { invoiceNo: true, buyerName: true } }, customer: { select: { name: true, isWalkIn: true } } } },
          variant: { select: { sku: true, product: { select: { name: true } } } },
        },
      });
      const good = items.filter((i) => i.condition === "GOOD");
      const bad = items.filter((i) => i.condition === "DAMAGED");
      return {
        key,
        title,
        columns: [text("Date"), text("Return no."), text("Invoice"), text("Customer"), text("SKU"), text("Product"), text("Batch"), text("Condition"), num("Pieces"), money("Value"), text("Reason")],
        rows: items.map((i) => [
          day(i.saleReturn.entryDate),
          i.saleReturn.documentNo ?? "",
          i.saleReturn.sale.invoiceNo ?? "",
          // A retail return names its buyer, not the built-in walk-in account.
          buyerLabel({ buyerName: i.saleReturn.sale.buyerName, customer: i.saleReturn.customer }),
          i.variant.sku,
          i.variant.product.name,
          i.batch,
          i.condition === "GOOD" ? "Good" : "Damaged",
          i.quantity.toNumber(),
          n(i.lineTotal),
          i.saleReturn.reason,
        ]),
        totals: [
          "Total",
          `Good ${sum(good.map((i) => i.quantity)).toNumber()} pcs`,
          `Damaged ${sum(bad.map((i) => i.quantity)).toNumber()} pcs`,
          null, null, null, null, null,
          sum(items.map((i) => i.quantity)).toNumber(),
          n(sum(items.map((i) => i.lineTotal))),
          null,
        ],
      };
    }
    case "stock-in": {
      const items = await prisma.stockInItem.findMany({
        where: { stockIn: approved },
        orderBy: { stockIn: { entryDate: "asc" } },
        select: {
          batch: true,
          quantity: true,
          lineTotal: true,
          landedUnitCost: true,
          stockIn: { select: { entryDate: true, documentNo: true, supplierRef: true, supplier: { select: { name: true } } } },
          variant: { select: { sku: true, product: { select: { name: true } } } },
        },
      });
      const sorted = items.sort((a, b) => a.stockIn.supplier.name.localeCompare(b.stockIn.supplier.name));
      return {
        key,
        title,
        columns: [text("Supplier"), text("Date"), text("Document"), text("Supplier ref"), text("Batch"), text("SKU"), text("Product"), num("Pieces"), money("Line total"), money("Landed cost / pc")],
        rows: sorted.map((i) => [
          i.stockIn.supplier.name,
          day(i.stockIn.entryDate),
          i.stockIn.documentNo ?? "",
          i.stockIn.supplierRef ?? "",
          i.batch,
          i.variant.sku,
          i.variant.product.name,
          i.quantity.toNumber(),
          n(i.lineTotal),
          n(i.landedUnitCost),
        ]),
        totals: ["Total", null, null, null, null, null, null, sum(items.map((i) => i.quantity)).toNumber(), n(sum(items.map((i) => i.lineTotal))), null],
      };
    }
    case "partner-statement": {
      const { partners } = await partnerStatements(range);
      return {
        key,
        title,
        columns: [text("Partner"), num("Share %"), money("Opening capital"), money("Capital in"), money("Profit share"), money("Withdrawals"), money("Dividends"), money("Balance")],
        rows: partners.map((p) => [p.name, p.sharePercent.toNumber(), n(p.openingCapital), n(p.capitalIn), n(p.profitShare), n(p.withdrawals), n(p.dividends), n(p.balance)]),
        totals: [
          "Total",
          sum(partners.map((p) => p.sharePercent)).toNumber(),
          n(sum(partners.map((p) => p.openingCapital))),
          n(sum(partners.map((p) => p.capitalIn))),
          n(sum(partners.map((p) => p.profitShare))),
          n(sum(partners.map((p) => p.withdrawals))),
          n(sum(partners.map((p) => p.dividends))),
          n(sum(partners.map((p) => p.balance))),
        ],
      };
    }
    case "stock-ledger": {
      const moves = await prisma.stockMovement.findMany({
        where: range ? { movementDate: { gte: range.start, lt: range.endExclusive } } : {},
        orderBy: [{ movementDate: "asc" }, { createdAt: "asc" }],
        take: 5000,
        select: { movementDate: true, type: true, bucket: true, batch: true, quantity: true, unitCost: true, sourceType: true, variant: { select: { sku: true, product: { select: { name: true } } } } },
      });
      return {
        key,
        title: moves.length === 5000 ? `${title} (first 5,000 rows - narrow the dates)` : title,
        columns: [text("Date"), text("SKU"), text("Product"), text("Batch"), text("Type"), text("Bucket"), text("Source"), num("Pieces (+/-)"), ...(full ? [money("Cost / pc")] : [])],
        rows: moves.map((m) => [
          day(m.movementDate),
          m.variant.sku,
          m.variant.product.name,
          m.batch,
          m.type.replace("_", " ").toLowerCase(),
          m.bucket === "SELLABLE" ? "Sellable" : "Damaged",
          m.sourceType,
          m.quantity.toNumber(),
          ...(full ? [n(m.unitCost)] : []),
        ]),
      };
    }
  }
}
