import Link from "next/link";
import { CalendarClock, CheckCircle2, ChevronDown, Lock, ShieldCheck } from "lucide-react";
import { requirePagePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { getBusinessTimeZone, getCurrency } from "@/lib/settings";
import { businessMonthRange, toBusinessMonthKey } from "@/lib/business-time";
import { profitAndLoss } from "@/lib/finance";
import { Decimal } from "@/lib/money";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { StatTile } from "@/components/entries/list-kit";
import { MonthActions } from "./month-actions";

const PENDING_MODELS = ["stockIn", "sale", "saleReturn", "stockAdjustment", "expense", "payment", "partnerTransaction"] as const;

function previousMonths(current: string, count: number): string[] {
  const [y, m] = current.split("-").map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

/** "2026-11" -> "November 2026" */
const monthName = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

type Figures = { sales: string; expenses: string; netProfit: string; invoices: number };

export default async function MonthClosingPage() {
  await requirePagePermission("period:lock");
  const tz = await getBusinessTimeZone();
  const current = toBusinessMonthKey(new Date(), tz);
  const months = previousMonths(current, 13);
  const [locks, currency] = await Promise.all([
    prisma.periodLock.findMany({ where: { month: { in: months } }, include: { lockedBy: { select: { name: true } }, reopenedBy: { select: { name: true } } } }),
    getCurrency(),
  ]);
  const byMonth = new Map(locks.map((l) => [l.month, l]));

  const data = await Promise.all(
    months.map(async (m) => {
      const range = businessMonthRange(m, tz);
      const where = { status: "PENDING" as const, entryDate: { gte: range.start, lt: range.endExclusive } };
      const [counts, pl] = await Promise.all([
        Promise.all(PENDING_MODELS.map((model) => (prisma[model] as unknown as { count(a: { where: typeof where }): Promise<number> }).count({ where }))),
        profitAndLoss(range),
      ]);
      return { pending: counts.reduce((a, b) => a + b, 0), pl };
    })
  );

  const rows = months.map((m, i) => {
    const lock = byMonth.get(m);
    const locked = Boolean(lock?.isLocked);
    const snap = (lock?.snapshot ?? null) as {
      sales?: string;
      returns?: string;
      settlementDiscounts?: string;
      expenses?: string;
      netProfit?: string;
      invoiceCount?: number;
    } | null;
    const live = data[i]!;
    // A closed month shows the figures it was closed with; any other month shows today's figures.
    const fig: Figures =
      locked && snap?.netProfit !== undefined
        ? {
            // Sales after returns and payment discounts, as on the dashboard (older snapshots have no discounts).
            sales: new Decimal(snap.sales ?? 0).minus(snap.returns ?? 0).minus(snap.settlementDiscounts ?? 0).toString(),
            expenses: snap.expenses ?? "0", netProfit: snap.netProfit, invoices: snap.invoiceCount ?? 0 }
        : { sales: live.pl.netSales.minus(live.pl.settlementDiscounts).toString(), expenses: live.pl.expenses.toString(), netProfit: live.pl.netProfit.toString(), invoices: live.pl.invoiceCount };
    const active = locked || Boolean(lock?.reopenedAt) || live.pending > 0 || fig.invoices > 0 || Number(fig.expenses) > 0 || Number(fig.sales) > 0;
    return { month: m, label: monthName(m), lock, locked, pending: live.pending, fig, active, isCurrent: m === current };
  });

  const thisMonth = rows[0]!;
  const past = rows.slice(1);
  const activePast = past.filter((r) => r.active);
  const quiet = past.filter((r) => !r.active);
  const closedCount = past.filter((r) => r.locked).length;
  const blocking = past.reduce((a, r) => a + (r.locked ? 0 : r.pending), 0);
  const lastClosed = past
    .filter((r) => r.locked && r.lock)
    .sort((a, b) => b.lock!.lockedAt.getTime() - a.lock!.lockedAt.getTime())[0];
  const money = (v: string | number) => formatCurrency(v, currency);
  const profitTone = (v: string) => (Number(v) < 0 ? "text-red-700" : Number(v) > 0 ? "text-emerald-700" : "text-slate-900");

  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader
        title="Month Closing"
        description="Closing a month freezes it: nothing dated in it can be added, approved, changed or cancelled until it is reopened with a reason."
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label={`${thisMonth.label} (open)`} value={money(thisMonth.fig.netProfit)} hint={`Net profit so far · ${thisMonth.fig.invoices} invoice${thisMonth.fig.invoices === 1 ? "" : "s"}`} tone={Number(thisMonth.fig.netProfit) < 0 ? "amber" : "green"} />
        <StatTile label="Closed months" value={String(closedCount)} hint={`of the last ${past.length} months`} />
        <StatTile label="Waiting for approval" value={String(blocking)} hint={blocking ? "These block closing their months" : "Nothing blocks closing"} tone={blocking ? "amber" : undefined} />
        <StatTile label="Last closed" value={lastClosed ? lastClosed.label : "None yet"} hint={lastClosed?.lock ? `by ${lastClosed.lock.lockedBy.name}` : "No month has been closed"} />
      </div>

      {/* The month in progress */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/60 px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-100 text-indigo-700">
            <CalendarClock className="h-5 w-5" />
          </span>
          <div>
            <p className="font-semibold text-slate-900">{thisMonth.label}</p>
            <p className="text-xs text-slate-600">In progress: it can be closed once the month has finished.</p>
          </div>
        </div>
        <div className="flex gap-6 text-sm">
          <Figure label="Net sales" value={money(thisMonth.fig.sales)} />
          <Figure label="Expenses" value={money(thisMonth.fig.expenses)} />
          <Figure label="Net profit" value={money(thisMonth.fig.netProfit)} tone={profitTone(thisMonth.fig.netProfit)} />
        </div>
      </section>

      {/* Finished months with activity */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Finished months</h2>
          <p className="text-xs text-slate-500">Approve or reject every pending entry of a month before closing it.</p>
        </div>
        {activePast.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">No finished month has any entries yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {activePast.map((r) => (
              <li key={r.month} className={`px-5 py-4 ${r.locked ? "bg-slate-50/60" : ""}`}>
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
                  <div className="flex min-w-[10rem] items-center gap-3">
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${r.locked ? "bg-slate-900 text-white" : r.pending ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700"}`}>
                      {r.locked ? <Lock className="h-4 w-4" /> : r.pending ? <CalendarClock className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
                    </span>
                    <div>
                      <p className="font-semibold text-slate-900">{r.label}</p>
                      <p className={`text-xs font-medium ${r.locked ? "text-slate-500" : r.pending ? "text-amber-700" : "text-emerald-700"}`}>
                        {r.locked ? "Closed" : r.pending ? `${r.pending} pending ${r.pending === 1 ? "entry" : "entries"}` : "Ready to close"}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-1 flex-wrap justify-start gap-x-8 gap-y-2 text-sm sm:justify-center">
                    <Figure label="Net sales" value={money(r.fig.sales)} />
                    <Figure label="Expenses" value={money(r.fig.expenses)} />
                    <Figure label={r.locked ? "Net profit at close" : "Net profit"} value={money(r.fig.netProfit)} tone={profitTone(r.fig.netProfit)} />
                  </div>

                  <div className="flex items-center gap-3">
                    {!r.locked && r.pending > 0 && (
                      <Link href="/approvals" className="text-xs font-semibold text-amber-700 hover:underline">
                        Review pending
                      </Link>
                    )}
                    <MonthActions month={r.month} label={r.label} locked={r.locked} canClose={r.pending === 0} />
                  </div>
                </div>

                {(r.lock?.lockedAt || r.lock?.reopenedAt) && (
                  <div className="mt-2 space-y-0.5 pl-12 text-xs text-slate-500">
                    {r.locked && r.lock && (
                      <p>
                        Closed by {r.lock.lockedBy.name} · {formatDateTime(r.lock.lockedAt)}
                      </p>
                    )}
                    {r.lock?.reopenedAt && (
                      <p>
                        Reopened by {r.lock.reopenedBy?.name} · {formatDateTime(r.lock.reopenedAt)}: {r.lock.reopenReason}
                      </p>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Months with nothing in them */}
      {quiet.length > 0 && (
        <details className="group overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
          <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <span className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-slate-400" />
              {quiet.length} quiet month{quiet.length === 1 ? "" : "s"} with no entries
            </span>
            <ChevronDown className="h-4 w-4 text-slate-400 transition group-open:rotate-180" />
          </summary>
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {quiet.map((r) => (
              <li key={r.month} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                <span className="text-slate-700">{r.label}</span>
                <MonthActions month={r.month} label={r.label} locked={r.locked} canClose />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Figure({ label, value, tone = "text-slate-900" }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`font-semibold tabular-nums ${tone}`}>{value}</p>
    </div>
  );
}
