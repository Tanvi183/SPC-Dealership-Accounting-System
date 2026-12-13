import { Archive, Banknote, FileDown, FileSpreadsheet, PiggyBank } from "lucide-react";
import { listArchive } from "@/lib/archive";
import { ArchiveTable } from "../archive/archive-table";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { cashBalances } from "@/lib/finance";
import { todayKey } from "@/lib/entries/list-query";
import { investmentTotals, moneyEntryLabel } from "@/lib/money-book";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Card, Table, td, tdNum, th } from "@/components/entries/ui";
import { AddDeductForm, DeleteMoneyEntryButton, TransferForm } from "./money-forms";

const exportBtn =
  "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50";

const MONEY_LABEL = { CASH: "Cash in hand", BANK: "Bank account", MOBILE: "Mobile banking" } as const;

export default async function MoneyPage() {
  const session = await requirePagePermission("catalog:view_cost");
  const canManage = hasPermission(session.user.role, "partners:manage");
  const [currency, cash, totals, entries, today] = await Promise.all([
    getCurrency(),
    cashBalances(),
    investmentTotals(),
    prisma.moneyEntry.findMany({
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: 200,
      include: { createdBy: { select: { name: true } } },
    }),
    todayKey(),
  ]);
  const archived = await listArchive("MoneyEntry");

  return (
    <div className="space-y-5">
      <PageHeader
        title="Investment & Money"
        description="Money put into the business, and moving money between cash, bank and mobile banking. Sales add to the method they were paid by; expenses and company payments take from it."
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Total investment"
          value={formatCurrency(totals.net, currency)}
          hint={totals.takenOut.gt(0) ? `Added ${formatCurrency(totals.putIn, currency)} · deducted ${formatCurrency(totals.takenOut, currency)}` : "All money put into the business"}
          icon={<PiggyBank className="h-5 w-5" />}
          tone="emerald"
        />
        {(["CASH", "BANK", "MOBILE"] as const).map((m) => (
          <StatCard
            key={m}
            label={MONEY_LABEL[m]}
            value={formatCurrency(cash[m].balance, currency)}
            hint="Money you have now"
            icon={<Banknote className="h-5 w-5" />}
            tone={cash[m].balance.isNegative() ? "amber" : "slate"}
          />
        ))}
      </div>

      {canManage && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <AddDeductForm today={today} currency={currency} />
          <TransferForm today={today} currency={currency} />
        </div>
      )}

      <Card
        title="History"
        actions={
          <div className="flex flex-wrap gap-2">
            <a href="/api/money/export?format=pdf" className={exportBtn}>
              <FileDown className="h-4 w-4" /> PDF
            </a>
            <a href="/api/money/export" className={exportBtn}>
              <FileSpreadsheet className="h-4 w-4" /> Excel
            </a>
          </div>
        }
      >
        <Table
          head={
            <tr>
              <th className={th}>Date</th>
              <th className={th}>What</th>
              <th className={`${th} text-right`}>Amount</th>
              <th className={th}>Note</th>
              <th className={th}>By</th>
              {canManage && <th className={th} />}
            </tr>
          }
          empty="No investments or transfers yet."
        >
          {entries.map((e) => (
            <tr key={e.id}>
              <td className={td}>{formatDate(e.entryDate)}</td>
              <td className={td}>
                <span className={e.type === "INVESTMENT" ? "font-medium text-emerald-700" : e.type === "WITHDRAWAL" ? "font-medium text-red-700" : "text-slate-800"}>{moneyEntryLabel(e)}</span>
              </td>
              <td className={tdNum}>{e.type === "WITHDRAWAL" ? "−" : ""}{formatCurrency(e.amount, currency)}</td>
              <td className={`${td} text-slate-600`}>{e.note ?? "—"}</td>
              <td className={`${td} text-slate-600`}>{e.createdBy.name}</td>
              {canManage && (
                <td className={`${td} text-right`}>
                  <DeleteMoneyEntryButton id={e.id} label={`${moneyEntryLabel(e)}, ${formatCurrency(e.amount, currency)}`} />
                </td>
              )}
            </tr>
          ))}
        </Table>
      </Card>

      <section id="archive" className="scroll-mt-24 space-y-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <Archive className="h-4 w-4 text-slate-500" /> Archive
          </h2>
          <p className="text-sm text-slate-500">
            Deleted entries, kept as they were. They no longer count in the balances.{canManage ? " Restore one, or delete it forever." : ""}
          </p>
        </div>
        <ArchiveTable rows={archived} currency={currency} isAdmin={canManage} withStatus={false} />
      </section>
    </div>
  );
}
