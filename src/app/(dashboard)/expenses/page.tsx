import Link from "next/link";
import { Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { dec } from "@/lib/money";
import { visibleEntriesWhere } from "@/lib/entries/access";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams } from "@/lib/entries/list-query";
import { PageHeader } from "@/components/page-header";
import { Card, FilterBar, LinkButton, Pager, Stat, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { CategoryManager } from "./category-manager";

export default async function ExpensesListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const p = readListParams(await searchParams);
  const categoryId = p.raw.categoryId;
  const where: Prisma.ExpenseWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(p.status ? { status: p.status } : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q ? { OR: [{ payee: { contains: p.q, mode: "insensitive" } }, { note: { contains: p.q, mode: "insensitive" } }] } : {}),
  };
  const [rows, total, byCategory, categories, currency] = await Promise.all([
    prisma.expense.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { category: { select: { name: true } }, createdBy: { select: { name: true } } },
    }),
    prisma.expense.count({ where }),
    prisma.expense.groupBy({ by: ["categoryId"], where: { ...where, status: "APPROVED" }, _sum: { amount: true } }),
    prisma.expenseCategory.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    getCurrency(),
  ]);
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const approvedTotal = byCategory.reduce((a, g) => a.plus(dec(g._sum.amount ?? 0)), dec(0));
  const isAdmin = hasPermission(session.user.role, "parties:manage");

  return (
    <div className="space-y-5">
      <PageHeader
        title="Expenses"
        description="Rent, salary, transport, utilities and other costs. Only approved expenses count in profit and cash."
        actions={
          hasPermission(session.user.role, "entries:create") ? (
            <LinkButton href="/expenses/new">
              <Plus className="h-4 w-4" /> New expense
            </LinkButton>
          ) : undefined
        }
      />
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Approved expenses (filtered)" value={formatCurrency(approvedTotal, currency)} />
        {byCategory
          .sort((a, b) => dec(b._sum.amount ?? 0).cmp(dec(a._sum.amount ?? 0)))
          .slice(0, 3)
          .map((g) => (
            <Stat key={g.categoryId} label={catName.get(g.categoryId) ?? "Archived category"} value={formatCurrency(g._sum.amount ?? 0, currency)} />
          ))}
      </div>
      <FilterBar
        action="/expenses"
        values={p.raw}
        search="Payee or note"
        selects={[{ name: "categoryId", label: "Category", options: categories.map((c) => ({ value: c.id, label: c.name })) }]}
      />
      <Table
        head={
          <tr>
            <th className={th}>Date</th>
            <th className={th}>Category</th>
            <th className={th}>Payee</th>
            <th className={th}>Method</th>
            <th className={`${th} text-right`}>Amount</th>
            <th className={th}>Entered by</th>
            <th className={th}>Status</th>
          </tr>
        }
        empty="No expenses match these filters."
      >
        {rows.map((r) => (
          <tr key={r.id} className="hover:bg-slate-50">
            <td className={td}>
              <Link href={`/expenses/${r.id}`} className="font-medium text-indigo-700 hover:underline">
                {formatDate(r.entryDate)}
              </Link>
            </td>
            <td className={td}>{r.category.name}</td>
            <td className={td}>{r.payee ?? "—"}</td>
            <td className={td}>{PAYMENT_METHOD_LABEL[r.method]}</td>
            <td className={tdNum}>{formatCurrency(r.amount, currency)}</td>
            <td className={td}>{r.createdBy.name}</td>
            <td className={td}>
              <StatusBadge status={r.status} />
            </td>
          </tr>
        ))}
      </Table>
      <Pager page={p.page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => pageHref("/expenses", p.raw, n)} />
      {isAdmin && (
        <Card title="Expense categories">
          <CategoryManager categories={categories} />
        </Card>
      )}
    </div>
  );
}
