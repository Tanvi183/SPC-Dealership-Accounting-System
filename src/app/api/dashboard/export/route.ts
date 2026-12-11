import { NextResponse, type NextRequest } from "next/server";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError, hasPermission } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { saleDeductions } from "@/lib/sale-returns";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO, dec, sum } from "@/lib/money";
import { formatStockForAlert, isVariantLow } from "@/lib/ledger";
import { cashBalances, customerBalances, stockValues, supplierBalances } from "@/lib/finance";
import { readReportRange } from "@/lib/report-range";
import { companySummary, getCompany } from "@/lib/company";
import { investmentTotals } from "@/lib/money-book";
import { damagedStock, expenseSplit, purchasesBySupplier, returnsGoodVsDamaged, topDebtors, topProductsAndCategories } from "@/lib/dashboard-insights";
import { todayKey } from "@/lib/entries/list-query";
import { buildBrandedPdf, type BrandedRow } from "@/lib/export/branded-pdf";
import { buildBrandedXlsx, type BrandedSheet } from "@/lib/export/branded-xlsx";

export const dynamic = "force-dynamic";

/** One line of a dashboard section: what, a short detail, and an amount (null = no money). */
interface Line {
  item: string;
  detail: string;
  amount: number | null;
}

/**
 * GET /api/dashboard/export[?format=pdf] with the dashboard's period (period, from, to) → the
 * dashboard figures as one report. Money balances, stock value, purchases and the expense split
 * only for roles that see costs (Admin, Shareholder), as on the dashboard.
 */
export async function GET(req: NextRequest) {
  let session;
  try {
    session = await requireAnyPermission(["dashboard:view"]);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.message.startsWith("Authentication") ? 401 : 403 });
    }
    throw error;
  }
  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const asPdf = sp.format === "pdf";
  const canCost = hasPermission(session.user.role, "catalog:view_cost");
  const range = await readReportRange(sp, "month");
  const r = range.range;
  const inRange = r ? { entryDate: { gte: r.start, lt: r.endExclusive } } : {};

  const [currency, today, setting, salesAgg, expenseAgg, cBal, sBal, cash, values, variants, invested] = await Promise.all([
    getCurrency(),
    todayKey(),
    prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } }),
    prisma.sale.aggregate({ where: { status: "APPROVED", ...inRange }, _sum: { total: true, paidAmount: true }, _count: true }),
    prisma.expense.aggregate({ where: { status: "APPROVED", ...inRange }, _sum: { amount: true }, _count: true }),
    customerBalances(),
    canCost ? supplierBalances() : Promise.resolve(null),
    canCost ? cashBalances() : Promise.resolve(null),
    stockValues(),
    prisma.variant.findMany({
      where: { deletedAt: null, isActive: true, product: { deletedAt: null, isActive: true } },
      select: { id: true, sku: true, unitsPerBox: true, sqftPerBox: true, lowStockLevel: true, product: { select: { name: true } } },
    }),
    canCost ? investmentTotals().then((t) => t.net) : Promise.resolve(null),
  ]);
  const company = canCost ? await getCompany() : null;
  const companyInfo = company ? await companySummary(company) : null;
  const [tops, returns, expSplit, debtors, bySupplier, damaged] = await Promise.all([
    topProductsAndCategories(r),
    returnsGoodVsDamaged(r),
    canCost ? expenseSplit(r) : Promise.resolve([]),
    topDebtors(cBal),
    canCost ? purchasesBySupplier(r) : Promise.resolve([]),
    damagedStock(values),
  ]);

  const n = (v: { toNumber(): number }) => Number(v.toNumber().toFixed(2));
  const money = (v: number) => formatCurrency(v, currency);
  const deducted = await saleDeductions(prisma, { status: "APPROVED", ...inRange });
  const salesTotal = n(dec(salesAgg._sum.total ?? 0).minus(deducted.returned).minus(deducted.discount));
  const expensesTotal = n(dec(expenseAgg._sum.amount ?? 0));
  const owing = [...cBal.values()].filter((b) => b.due.gt(0));
  const totalDue = n(sum(owing.map((b) => b.due)));
  const advance = companyInfo?.owed.isNegative() ? n(companyInfo.owed.negated()) : null;
  const payable = sBal ? n(sum([...sBal.values()].map((b) => (b.payable.gt(0) ? b.payable : ZERO)))) : 0;
  const sellable = new Map(values.filter((v) => v.bucket === "SELLABLE").map((v) => [v.variantId, v]));
  const stockValue = n(sum(values.filter((v) => v.bucket === "SELLABLE").map((v) => v.value)));
  const damagedValue = n(sum(values.filter((v) => v.bucket === "DAMAGED").map((v) => v.value)));
  const low = variants
    .map((v) => ({ ...v, qty: sellable.get(v.id)?.quantity ?? ZERO }))
    .filter((v) => isVariantLow(v.qty, v))
    .sort((a, b) => a.qty.cmp(b.qty));
  const share = (v: number, of: number) => (of > 0 ? `${Math.round((v / of) * 100)}% of the total` : "");
  const purchasesTotal = bySupplier.reduce((a, s) => a + s.value, 0);
  const plural = (k: number, one: string, many: string) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;

  // Headline cards: money in hand for cost viewers, otherwise the period's activity.
  const cards: Array<{ label: string; value: number | string }> = cash
    ? [
        { label: "Cash in hand", value: n(cash.CASH.balance) },
        { label: "Bank account", value: n(cash.BANK.balance) },
        { label: "Mobile banking", value: n(cash.MOBILE.balance) },
        { label: "Stock value", value: stockValue },
      ]
    : [
        { label: "Sales", value: salesTotal },
        { label: "Expenses", value: expensesTotal },
        { label: "Customer dues", value: totalDue },
        { label: "Low stock items", value: String(low.length) },
      ];

  const summary: Line[] = [
    { item: "Sales", detail: `${plural(salesAgg._count, "approved invoice", "approved invoices")} in the period, after returns and discounts`, amount: salesTotal },
    { item: "Expenses", detail: `${plural(expenseAgg._count, "approved expense", "approved expenses")} in the period`, amount: expensesTotal },
    { item: "Customer dues", detail: `${plural(owing.length, "customer owes", "customers owe")} (all time)`, amount: totalDue },
    ...(canCost
      ? [
          advance !== null
            ? { item: "Advance with company", detail: "Paid ahead; used up by the next deliveries", amount: advance }
            : { item: "Payable to company", detail: companyInfo?.creditUsedPct != null ? `${companyInfo.creditUsedPct}% of credit limit used` : "What we owe the company", amount: payable },
          ...(invested !== null ? [{ item: "Total investment", detail: "Money put in, less money taken out", amount: n(invested) }] : []),
          { item: "Stock value", detail: "Sellable stock, at buying price", amount: stockValue },
          ...(damagedValue > 0 ? [{ item: "Damaged stock value", detail: "At buying price", amount: damagedValue }] : []),
        ]
      : []),
    { item: "Low stock", detail: `${plural(low.length, "product", "products")} at or below the low level`, amount: null },
  ];
  const sections: Array<{ section: string; lines: Line[]; empty: string }> = [
    { section: "Summary", lines: summary, empty: "-" },
    { section: "Top products", lines: tops.products.map((p) => ({ item: p.label, detail: `${(p.extra ?? 0).toLocaleString("en-US")} pcs sold`, amount: p.value })), empty: "No sales in this period." },
    { section: "Top debtors", lines: debtors.map((d) => ({ item: d.label, detail: "Owes", amount: d.value })), empty: "No customer owes anything." },
    ...(canCost
      ? [
          { section: "Expenses by category", lines: expSplit.map((e) => ({ item: e.label, detail: share(e.value, expensesTotal), amount: e.value })), empty: "No expenses in this period." },
          { section: "Purchases by supplier", lines: bySupplier.map((s) => ({ item: s.label, detail: share(s.value, purchasesTotal), amount: s.value })), empty: "No purchases in this period." },
        ]
      : []),
    {
      section: "Returns",
      lines: [
        { item: "Good (back to stock)", detail: `${returns.good.pieces.toLocaleString("en-US")} pcs`, amount: returns.good.value },
        { item: "Damaged", detail: `${returns.damaged.pieces.toLocaleString("en-US")} pcs`, amount: returns.damaged.value },
      ],
      empty: "No returns in this period.",
    },
    { section: "Low stock", lines: low.map((v) => ({ item: `${v.sku} - ${v.product.name}`, detail: `${formatStockForAlert(v.qty, v)} left`, amount: null })), empty: "Nothing is low on stock." },
    {
      section: "Damaged stock",
      lines: damaged.map((d) => ({ item: `${d.sku} - ${d.name}`, detail: `${d.pieces.toLocaleString("en-US")} pcs`, amount: canCost ? d.value : null })),
      empty: "No damaged stock.",
    },
  ];

  const business = setting?.businessName ?? "STONEXT";
  const generated = formatDate(today);
  const title = "Dashboard";
  const subtitle = `Period: ${range.label}  |  Approved entries only`;
  const [first, ...rest] = sections;
  const toPdf = (lines: Line[]): BrandedRow[] => lines.map((l) => ({ cells: [l.item, l.detail, l.amount === null ? "" : money(l.amount)], amountTone: "ink" }));
  const toXlsx = (lines: Line[]): BrandedSheet["rows"] => lines.map((l) => ({ cells: [l.item, l.detail, l.amount], amountTone: "ink" }));

  const file = asPdf
    ? buildBrandedPdf({
        business,
        title,
        subtitle,
        generated,
        cards: cards.map((c) => ({ label: c.label, value: typeof c.value === "number" ? money(c.value) : c.value })),
        section: first!.section,
        columns: [
          { label: "Item", weight: 190, bold: true },
          { label: "Detail", weight: 210, muted: true },
          { label: "Amount", weight: 110, align: "right" },
        ],
        rows: toPdf(first!.lines),
        empty: first!.empty,
        more: rest.map((s) => ({ section: s.section, rows: toPdf(s.lines), empty: s.empty })),
        totals: [],
      })
    : buildBrandedXlsx({
        business,
        title,
        subtitle,
        generated,
        sheetName: "Dashboard",
        section: first!.section,
        cards,
        columns: [
          { label: "Item", width: 40, kind: "bold" },
          { label: "Detail", width: 46, kind: "muted" },
          { label: `Amount (${currency})`, width: 22, kind: "money" },
        ],
        rows: toXlsx(first!.lines),
        empty: first!.empty,
        more: rest.map((s) => ({ section: s.section, rows: toXlsx(s.lines), empty: s.empty })),
        totals: [],
      });

  await prisma.auditLog.create({
    data: {
      userId: session.user.id,
      action: "REPORT_EXPORTED",
      entity: "Report",
      entityId: "dashboard",
      after: { format: asPdf ? "pdf" : "xlsx", period: range.label },
      ip: await getRequestIp(),
    },
  });
  const span = range.from ? `${range.from}${range.to && range.to !== range.from ? `_${range.to}` : ""}` : "all";
  return new NextResponse(Buffer.from(file), {
    headers: {
      "Content-Type": asPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="spc-dashboard-${span}.${asPdf ? "pdf" : "xlsx"}"`,
      "Cache-Control": "no-store",
    },
  });
}
