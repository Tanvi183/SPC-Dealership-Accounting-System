import Link from "next/link";
import { Plus } from "lucide-react";
import type { EntryStatus, Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO, sum } from "@/lib/money";
import { invoiceDues } from "@/lib/balances";
import { visibleEntriesWhere } from "@/lib/entries/access";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams } from "@/lib/entries/list-query";
import { PageHeader } from "@/components/page-header";
import { FilterBar, LinkButton, Pager, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { StatTile, StatusTabs } from "@/components/entries/list-kit";

export default async function SalesListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const p = readListParams(await searchParams);
  const customerId = p.raw.customerId;

  const base: Prisma.SaleWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(customerId ? { customerId } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q
      ? { OR: [{ invoiceNo: { contains: p.q, mode: "insensitive" } }, { customer: { name: { contains: p.q, mode: "insensitive" } } }] }
      : {}),
  };
  const where: Prisma.SaleWhereInput = { ...base, ...(p.status ? { status: p.status } : {}) };

  const [rows, total, approvedRows, counts, customers, currency] = await Promise.all([
    prisma.sale.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { customer: { select: { name: true, phone: true } }, createdBy: { select: { name: true } }, _count: { select: { items: true } } },
    }),
    prisma.sale.count({ where }),
    prisma.sale.findMany({ where: { ...base, status: "APPROVED" }, select: { id: true, total: true, paidAmount: true } }),
    prisma.sale.groupBy({ by: ["status"], where: base, _count: true }),
    prisma.customer.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    getCurrency(),
  ]);

  // True remaining due per invoice: after later payments and returns, not just what was paid at sale.
  const [dues, pageDues] = await Promise.all([
    invoiceDues(prisma, approvedRows),
    invoiceDues(prisma, rows.filter((r) => r.status === "APPROVED")),
  ]);
  const salesValue = sum(approvedRows.map((r) => r.total));
  const outstanding = sum([...dues.values()].filter((d) => d.gt(0)));
  const received = salesValue.minus(outstanding);
  const owingCount = [...dues.values()].filter((d) => d.gt(0)).length;
  const countOf = (s?: EntryStatus) => (s ? (counts.find((c) => c.status === s)?._count ?? 0) : counts.reduce((a, c) => a + c._count, 0));
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);

  return (
    <div>
      <PageHeader
        title="Sales & Invoices"
        description="Invoices get their number and reduce stock when approved."
        actions={
          hasPermission(session.user.role, "entries:create") ? (
            <LinkButton href="/sales/new">
              <Plus className="h-4 w-4" /> New sale
            </LinkButton>
          ) : undefined
        }
      />

      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Sales value" value={money(salesValue)} hint={`${approvedRows.length} approved invoice${approvedRows.length === 1 ? "" : "s"}`} />
        <StatTile label="Received" value={money(received)} hint="At sale and paid later" tone="green" />
        <StatTile label="Still due" value={money(outstanding)} hint={owingCount ? `${owingCount} invoice${owingCount === 1 ? "" : "s"} unpaid` : "Everything is paid"} tone={outstanding.gt(0) ? "amber" : "green"} />
        <StatTile label="Waiting for approval" value={String(countOf("PENDING"))} hint="Not yet counted in stock or sales" tone={countOf("PENDING") ? "amber" : undefined} />
      </div>

      <StatusTabs path="/sales" raw={p.raw} current={p.status} counts={counts} />

      <FilterBar
        action="/sales"
        values={p.raw}
        statuses={false}
        search="Invoice no. or customer"
        selects={[{ name: "customerId", label: "Customer", options: customers.map((c) => ({ value: c.id, label: c.name })) }]}
      />

      <Table
        head={
          <tr>
            <th className={th}>Date</th>
            <th className={th}>Invoice</th>
            <th className={th}>Customer</th>
            <th className={`${th} text-right`}>Total</th>
            <th className={`${th} text-right`}>Due</th>
            <th className={th}>Status</th>
            <th className={th}>Entered by</th>
          </tr>
        }
        empty={p.q || customerId || p.status ? "No sales match these filters." : "No sales yet. Click New sale to make the first one."}
      >
        {rows.map((r) => {
          const due = r.status === "APPROVED" ? (pageDues.get(r.id) ?? ZERO) : null;
          return (
            <tr key={r.id} className="group hover:bg-slate-50">
              <td className={`${td} whitespace-nowrap text-slate-600`}>{formatDate(r.entryDate)}</td>
              <td className={td}>
                <Link href={`/sales/${r.id}`} className="font-mono text-sm font-semibold text-indigo-700 hover:underline">
                  {r.invoiceNo ?? "Draft"}
                </Link>
                <span className="block text-xs text-slate-400">
                  {r._count.items} product{r._count.items === 1 ? "" : "s"}
                </span>
              </td>
              <td className={td}>
                <Link href={`/customers/${r.customerId}`} className="font-medium text-slate-800 hover:text-indigo-700 hover:underline">
                  {r.customer.name}
                </Link>
                {r.customer.phone && <span className="block text-xs text-slate-400">{r.customer.phone}</span>}
              </td>
              <td className={`${tdNum} font-semibold`}>{money(r.total)}</td>
              <td className={tdNum}>
                {due === null ? (
                  <span className="text-slate-300">—</span>
                ) : due.gt(0) ? (
                  <span className="font-semibold text-amber-700">{money(due)}</span>
                ) : (
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700">Paid</span>
                )}
              </td>
              <td className={td}>
                <StatusBadge status={r.status} />
              </td>
              <td className={`${td} text-slate-500`}>{r.createdBy.name}</td>
            </tr>
          );
        })}
      </Table>
      <Pager page={p.page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => pageHref("/sales", p.raw, n)} />
    </div>
  );
}
