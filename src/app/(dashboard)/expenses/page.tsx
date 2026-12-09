import Link from "next/link";
import { Eye, FileDown, FileSpreadsheet, Paperclip, Wallet } from "lucide-react";
import type { EntryStatus, Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { dec, sum } from "@/lib/money";
import { visibleEntriesWhere } from "@/lib/entries/access";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams, todayKey } from "@/lib/entries/list-query";
import { PageHeader } from "@/components/page-header";
import { FilterBar, Pager, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { StatTile, StatusTabs } from "@/components/entries/list-kit";
import { NewExpenseDialog } from "./new-expense-dialog";

const btn = "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700";

export default async function ExpensesListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const p = readListParams(await searchParams);
  const categoryId = p.raw.categoryId;
  const canCreate = hasPermission(session.user.role, "entries:create");

  const base: Prisma.ExpenseWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(categoryId ? { categoryId } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q ? { OR: [{ payee: { contains: p.q, mode: "insensitive" } }, { note: { contains: p.q, mode: "insensitive" } }, { paidBy: { contains: p.q, mode: "insensitive" } }] } : {}),
  };
  const where: Prisma.ExpenseWhereInput = { ...base, ...(p.status ? { status: p.status } : {}) };
  const today = await todayKey();
  const monthStart = `${today.slice(0, 8)}01`;

  const [rows, total, counts, byCategory, categories, currency, thisMonth] = await Promise.all([
    prisma.expense.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { category: { select: { name: true } }, createdBy: { select: { name: true } }, stockIn: { select: { id: true, documentNo: true } } },
    }),
    prisma.expense.count({ where }),
    prisma.expense.groupBy({ by: ["status"], where: base, _count: true }),
    prisma.expense.groupBy({ by: ["categoryId"], where: { ...base, status: "APPROVED" }, _sum: { amount: true } }),
    prisma.expenseCategory.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    getCurrency(),
    prisma.expense.aggregate({
      where: { ...visibleEntriesWhere(viewer), status: "APPROVED", ...(await entryDateWhere({ from: monthStart, to: today })) },
      _sum: { amount: true },
      _count: true,
    }),
  ]);

  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const approvedTotal = sum(byCategory.map((g) => dec(g._sum.amount ?? 0)));
  const top = [...byCategory].sort((a, b) => dec(b._sum.amount ?? 0).cmp(dec(a._sum.amount ?? 0)))[0];
  const pending = counts.find((c) => c.status === ("PENDING" as EntryStatus))?._count ?? 0;
  const filtered = Boolean(p.q || categoryId || p.status || p.raw.from || p.raw.to);
  const nothingYet = !filtered && counts.length === 0;

  // Exports follow the filters on screen.
  const exportQs = new URLSearchParams(
    Object.entries(p.raw).filter((e): e is [string, string] => Boolean(e[1]) && ["status", "q", "categoryId", "from", "to"].includes(e[0]))
  ).toString();
  const exportBtn = "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50";
  const exports = (
    <>
      <a href={`/api/expenses/export?${exportQs ? `${exportQs}&` : ""}format=pdf`} className={exportBtn}>
        <FileDown className="h-4 w-4" /> PDF
      </a>
      <a href={`/api/expenses/export${exportQs ? `?${exportQs}` : ""}`} className={exportBtn}>
        <FileSpreadsheet className="h-4 w-4" /> Excel
      </a>
    </>
  );

  const dialog = canCreate ? (
    <NewExpenseDialog
      key={p.raw.new === "1" ? "open" : "closed"}
      autoOpen={p.raw.new === "1"}
      today={today}
      categories={categories}
      currency={currency}
      isAdmin={session.user.role === "ADMIN"}
      canAddCategory={hasPermission(session.user.role, "parties:manage")}
    />
  ) : undefined;

  return (
    <div>
      <PageHeader
        title="Expenses"
        description="Rent, salary, transport, utilities and other costs. Only approved expenses count in profit and cash."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {!nothingYet && exports}
            {dialog}
          </div>
        }
      />

      {nothingYet ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
            <Wallet className="h-6 w-6" />
          </span>
          <h2 className="mt-3 text-base font-semibold text-slate-900">No expenses recorded yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">Record rent, salaries, transport and bills here so profit and cash stay correct. Use the New expense button above.</p>
        </div>
      ) : (
        <>
          <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="This month" value={money(thisMonth._sum.amount ?? 0)} hint={`${thisMonth._count} approved expense${thisMonth._count === 1 ? "" : "s"}`} />
            <StatTile label={filtered ? "Approved (filtered)" : "Approved, all time"} value={money(approvedTotal)} hint={`${byCategory.length} categor${byCategory.length === 1 ? "y" : "ies"} used`} />
            <StatTile
              label="Biggest category"
              value={top ? (catName.get(top.categoryId) ?? "Archived category") : "—"}
              hint={top && approvedTotal.gt(0) ? `${money(top._sum.amount ?? 0)} · ${dec(top._sum.amount ?? 0).div(approvedTotal).times(100).toFixed(0)}% of spending` : "Nothing approved yet"}
            />
            <StatTile label="Waiting for approval" value={String(pending)} hint="Not yet counted in profit or cash" tone={pending ? "amber" : undefined} />
          </div>

          <StatusTabs path="/expenses" raw={p.raw} current={p.status} counts={counts} />

          <FilterBar
            action="/expenses"
            values={p.raw}
            statuses={false}
            search="Payee, staff or note"
            selects={[{ name: "categoryId", label: "Category", options: categories.map((c) => ({ value: c.id, label: c.name })) }]}
          />

          <Table
            head={
              <tr>
                <th className={th}>Date</th>
                <th className={th}>Category</th>
                <th className={th}>Paid to</th>
                <th className={th}>Paid from</th>
                <th className={`${th} text-right`}>Amount</th>
                <th className={th}>Status</th>
                <th className={`${th} w-16 text-right`}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            }
            empty="No expenses match these filters."
          >
            {rows.map((r) => {
              const live = r.status === "APPROVED" || r.status === "PENDING";
              const muted = live ? "" : "text-slate-400";
              return (
                <tr key={r.id} className={`hover:bg-slate-50 ${live ? "" : "bg-slate-50/40"}`}>
                  <td className={`${td} whitespace-nowrap ${live ? "text-slate-600" : muted}`}>
                    {formatDate(r.entryDate)}
                    <span className="block text-xs text-slate-400">by {r.createdBy.name}</span>
                  </td>
                  <td className={td}>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${live ? "bg-indigo-50 text-indigo-700" : "bg-slate-100 text-slate-500"}`}>{r.category.name}</span>
                  </td>
                  <td className={`${td} ${muted}`}>
                    <span className={live ? "font-medium text-slate-800" : ""}>{r.payee ?? <span className="text-slate-300">—</span>}</span>
                    {r.stockIn && (
                      <Link href={`/stock-in/${r.stockIn.id}`} className="block text-xs font-medium text-indigo-700 hover:underline">
                        Delivery cost · stock in {r.stockIn.documentNo ?? "(not approved)"}
                      </Link>
                    )}
                    {(r.note || r.paidBy) && <span className="block max-w-xs truncate text-xs text-slate-400">{[r.paidBy && `by ${r.paidBy}`, r.note].filter(Boolean).join(" · ")}</span>}
                  </td>
                  <td className={`${td} ${muted}`}>
                    {PAYMENT_METHOD_LABEL[r.method]}
                    {r.receiptUrl && <Paperclip className="ml-1.5 inline h-3.5 w-3.5 text-slate-400" aria-label="Has receipt" />}
                  </td>
                  <td className={`${tdNum} font-semibold ${live ? "text-slate-900" : muted}`}>{money(r.amount)}</td>
                  <td className={td}>
                    <StatusBadge status={r.status} />
                  </td>
                  <td className={`${td} py-2`}>
                    <div className="flex justify-end">
                      <Link href={`/expenses/${r.id}`} className={btn} title="View" aria-label="View expense">
                        <Eye className="h-4 w-4" />
                      </Link>
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
          <Pager page={p.page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => pageHref("/expenses", p.raw, n)} />
        </>
      )}
    </div>
  );
}
