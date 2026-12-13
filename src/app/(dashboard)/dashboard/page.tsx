import { buyerLabel } from "@/lib/walk-in";
import { investmentTotals } from "@/lib/money-book";
import { PARTNERS_PAGE } from "@/lib/features";
import Link from "next/link";
import { AlertTriangle, ArrowRightLeft, Banknote, FileDown, FileSpreadsheet, Package, PiggyBank, Plus, ReceiptText, Truck, Users, Wallet } from "lucide-react";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { saleDeductions, saleDeductionsById } from "@/lib/sale-returns";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO, dec, sum } from "@/lib/money";
import { formatStockForAlert, isVariantLow } from "@/lib/ledger";
import { cashBalances, customerBalances, partnerStatements, stockValues, supplierBalances } from "@/lib/finance";
import { readReportRange } from "@/lib/report-range";
import { companySummary, getCompany } from "@/lib/company";
import { damagedStock, expenseSplit, purchasesBySupplier, recentActivity, returnsGoodVsDamaged, topDebtors, topProductsAndCategories } from "@/lib/dashboard-insights";
import { ActivityCard, DamagedStockCard, RankedCard, ReturnsCard } from "@/components/dashboard/insights";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { RangePicker } from "@/components/entries/range-picker";
import { Card, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";

const MONEY_LABEL = { CASH: "Cash in hand", BANK: "Bank account", MOBILE: "Mobile banking" } as const;

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("dashboard:view");
  const role = session.user.role;
  const canCost = hasPermission(role, "catalog:view_cost");
  const isAdmin = role === "ADMIN";
  const range = await readReportRange(await searchParams, "month");
  const r = range.range;
  const inRange = r ? { entryDate: { gte: r.start, lt: r.endExclusive } } : {};

  const [currency, salesAgg, expenseAgg, cBal, sBal, cash, values, variants, recent, invested] =
    await Promise.all([
      getCurrency(),
      prisma.sale.aggregate({ where: { status: "APPROVED", ...inRange }, _sum: { total: true, paidAmount: true }, _count: true }),
      prisma.expense.aggregate({ where: { status: "APPROVED", ...inRange }, _sum: { amount: true } }),
      customerBalances(),
      canCost ? supplierBalances() : Promise.resolve(null),
      canCost ? cashBalances() : Promise.resolve(null),
      stockValues(),
      prisma.variant.findMany({
        where: { deletedAt: null, isActive: true, product: { deletedAt: null, isActive: true } },
        select: { id: true, sku: true, unitsPerBox: true, sqftPerBox: true, lowStockLevel: true, product: { select: { name: true } } },
      }),
      prisma.sale.findMany({
        where: isAdmin || role === "SHAREHOLDER" ? { status: { in: ["APPROVED", "PENDING"] } } : { createdById: session.user.id },
        orderBy: { createdAt: "desc" },
        take: 8,
        include: { customer: { select: { name: true, isWalkIn: true } } },
      }),
      canCost ? investmentTotals().then((t) => t.net) : Promise.resolve(null),
    ]);

  // Sales after returns and payment discounts, like the Sales page and the P&L.
  const [deducted, recentLess] = await Promise.all([
    saleDeductions(prisma, { status: "APPROVED", ...inRange }),
    saleDeductionsById(prisma, recent.filter((s) => s.status === "APPROVED").map((s) => s.id)),
  ]);
  const company = canCost ? await getCompany() : null;
  const companyInfo = company ? await companySummary(company) : null;
  const companyPct = companyInfo?.creditUsedPct ?? null;

  const [tops, byReturns, expSplit, debtors, bySupplier, partners, activity, damagedRows] = await Promise.all([
    topProductsAndCategories(r),
    returnsGoodVsDamaged(r),
    canCost ? expenseSplit(r) : Promise.resolve([]),
    topDebtors(cBal),
    canCost ? purchasesBySupplier(r) : Promise.resolve([]),
    canCost && PARTNERS_PAGE ? partnerStatements(r) : Promise.resolve(null),
    isAdmin ? recentActivity() : Promise.resolve([]),
    damagedStock(values),
  ]);

  const totalDue = sum([...cBal.values()].map((b) => (b.due.gt(0) ? b.due : ZERO)));
  const owingCustomers = [...cBal.values()].filter((b) => b.due.gt(0)).length;
  const advance = companyInfo?.owed.isNegative() ? companyInfo.owed.negated() : null;
  const totalPayable = sBal ? sum([...sBal.values()].map((b) => (b.payable.gt(0) ? b.payable : ZERO))) : ZERO;
  const sellable = new Map(values.filter((v) => v.bucket === "SELLABLE").map((v) => [v.variantId, v]));
  const stockValue = sum(values.filter((v) => v.bucket === "SELLABLE").map((v) => v.value));
  const damagedValue = sum(values.filter((v) => v.bucket === "DAMAGED").map((v) => v.value));
  const low = variants
    .map((v) => ({ ...v, qty: sellable.get(v.id)?.quantity ?? ZERO }))
    .filter((v) => isVariantLow(v.qty, v))
    .sort((a, b) => a.qty.cmp(b.qty));
  const salesTotal = dec(salesAgg._sum.total ?? 0).minus(deducted.returned).minus(deducted.discount);
  const expensesTotal = dec(expenseAgg._sum.amount ?? 0);
  // PDF / Excel of the dashboard for the period picked below.
  const exportQs = new URLSearchParams(range.preset === "custom" ? { period: "custom", from: range.from, to: range.to } : { period: range.preset }).toString();
  const exportBtn = "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50";

  return (
    <div className="space-y-5">
      <PageHeader
        title="Dashboard"
        description={`Welcome back, ${session.user.name}. Figures count approved entries only.`}
        actions={
          <div className="flex flex-wrap gap-2">
            <a href={`/api/dashboard/export?${exportQs}&format=pdf`} className={exportBtn}>
              <FileDown className="h-4 w-4" /> PDF
            </a>
            <a href={`/api/dashboard/export?${exportQs}`} className={exportBtn}>
              <FileSpreadsheet className="h-4 w-4" /> Excel
            </a>
          </div>
        }
      />
      <RangePicker action="/dashboard" value={range} />

      {company && companyInfo && ((companyPct !== null && companyPct >= 80) || companyInfo.due?.overdue) && (
        <Link
          href="/company"
          className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {companyInfo.due?.overdue
              ? `Payment to ${company.name} is overdue: ${formatCurrency(companyInfo.due.amount, currency)} was due on ${formatDate(companyInfo.due.dueDate)}.`
              : `You have used ${companyPct}% of your credit limit with ${company.name}.`}{" "}
            <span className="font-semibold underline">Open company account</span>
          </span>
        </Link>
      )}

      {invested && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
              <PiggyBank className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-medium text-emerald-800">Total investment</p>
              <p className="text-xl font-semibold tabular-nums text-slate-900">{formatCurrency(invested, currency)}</p>
            </div>
          </div>
          {isAdmin ? (
            <div className="flex flex-wrap gap-2">
              <Link href="/money#invest" className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-700">
                <Plus className="h-4 w-4" /> Add / deduct money
              </Link>
              <Link href="/money#transfer" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                <ArrowRightLeft className="h-4 w-4" /> Cash to bank
              </Link>
            </div>
          ) : (
            <Link href="/money" className="text-sm font-semibold text-emerald-800 hover:underline">
              View history
            </Link>
          )}
        </div>
      )}

      {cash && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {(["CASH", "BANK", "MOBILE"] as const).map((m) => {
            const short = cash[m].balance.isNegative();
            return (
              <StatCard
                key={m}
                label={MONEY_LABEL[m]}
                value={formatCurrency(cash[m].balance, currency)}
                hint={short ? "More paid out than came in. Add investment" : "Money you have now"}
                icon={<Banknote className="h-5 w-5" />}
                tone={short ? "amber" : "emerald"}
                href="/money"
              />
            );
          })}
          <StatCard
            label="Stock value"
            value={formatCurrency(stockValue, currency)}
            hint={damagedValue.gt(0) ? `+ ${formatCurrency(damagedValue, currency)} damaged` : "Sellable stock, at buying price"}
            icon={<Package className="h-5 w-5" />}
            tone="indigo"
            href="/stock"
          />
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Sales" value={formatCurrency(salesTotal, currency)} hint={`${salesAgg._count} invoices${deducted.returned.plus(deducted.discount).gt(0) ? " · after returns & discounts" : ""}`} icon={<ReceiptText className="h-5 w-5" />} tone="indigo" href="/sales?status=APPROVED" />
        <StatCard label="Expenses" value={formatCurrency(expensesTotal, currency)} hint="Approved in period" icon={<Wallet className="h-5 w-5" />} tone="amber" href="/expenses?status=APPROVED" />
        <StatCard label="Customer dues" value={formatCurrency(totalDue, currency)} hint={`${owingCustomers} customers owe`} icon={<Users className="h-5 w-5" />} tone="sky" href="/customers?show=owing" />
        {sBal && (
          <StatCard
            label={advance ? "Advance with company" : "Payable to company"}
            value={formatCurrency(advance ?? totalPayable, currency)}
            hint={advance ? "Paid ahead; used up by the next deliveries" : companyPct !== null ? `${companyPct}% of credit limit used` : "What we owe the company"}
            icon={<Truck className="h-5 w-5" />}
            tone={companyPct !== null && companyPct >= 80 ? "amber" : undefined}
            href="/company"
          />
        )}
        {!sBal && (
          <StatCard
            label="Low stock"
            value={String(low.length)}
            hint="At or below low level"
            icon={<AlertTriangle className="h-5 w-5" />}
            tone={low.length ? "amber" : "slate"}
            href="/stock?filter=low"
          />
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card title={isAdmin || role === "SHAREHOLDER" ? "Recent sales" : "My recent sales"}>
          <Table
            head={
              <tr>
                <th className={th}>Date</th>
                <th className={th}>Customer</th>
                <th className={`${th} text-right`}>Total</th>
                <th className={th}>Status</th>
              </tr>
            }
            empty="No sales yet."
          >
            {recent.map((s) => (
              <tr key={s.id}>
                <td className={td}>
                  <Link href={`/sales/${s.id}`} className="text-indigo-700 hover:underline">
                    {formatDate(s.entryDate)}
                  </Link>
                </td>
                <td className={td}>{buyerLabel(s)}</td>
                <td className={tdNum}>{formatCurrency(s.total.minus(recentLess.get(s.id) ?? 0), currency)}</td>
                <td className={td}>
                  <StatusBadge status={s.status} />
                </td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Low stock">
          <Table
            head={
              <tr>
                <th className={th}>SKU</th>
                <th className={th}>Product</th>
                <th className={`${th} text-right`}>Sellable</th>
              </tr>
            }
            empty="Nothing is low on stock."
          >
            {low.slice(0, 10).map((v) => (
              <tr key={v.id}>
                <td className={td}>
                  <Link href={`/stock/${v.id}`} className="font-mono text-xs font-semibold text-indigo-700 hover:underline">
                    {v.sku}
                  </Link>
                </td>
                <td className={td}>{v.product.name}</td>
                <td className={`${tdNum} ${v.qty.lte(0) ? "text-red-700" : "text-amber-700"}`}>{formatStockForAlert(v.qty, v)}</td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <RankedCard title="Top products" rows={tops.products} currency={currency} empty="No sales in this period." unit="pcs" />
        <RankedCard title="Top debtors" rows={debtors} currency={currency} empty="No customer owes anything." />
        <ReturnsCard good={byReturns.good} damaged={byReturns.damaged} currency={currency} />
        {canCost && <RankedCard title="Purchases by supplier" rows={bySupplier} currency={currency} empty="No purchases in this period." />}
        {canCost && <RankedCard title="Expenses by category" rows={expSplit} currency={currency} empty="No expenses in this period." />}
        {partners && (
          <RankedCard
            title="Partner profit shares"
            rows={partners.partners.map((p) => ({ label: `${p.name} (${p.sharePercent.toString()}%)`, value: Math.max(0, p.profitShare.toNumber()) }))}
            currency={currency}
            empty="No partners set up."
          />
        )}
        <DamagedStockCard rows={damagedRows} currency={currency} canCost={canCost} />
        {isAdmin && <ActivityCard rows={activity} />}
      </div>
    </div>
  );
}
