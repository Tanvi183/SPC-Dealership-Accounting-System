import Link from "next/link";
import { Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { sum } from "@/lib/money";
import { visibleEntriesWhere } from "@/lib/entries/access";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams } from "@/lib/entries/list-query";
import { PageHeader } from "@/components/page-header";
import { FilterBar, LinkButton, Pager, Stat, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";

export default async function SalesListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const p = readListParams(await searchParams);
  const customerId = p.raw.customerId;

  const where: Prisma.SaleWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(p.status ? { status: p.status } : {}),
    ...(customerId ? { customerId } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q
      ? { OR: [{ invoiceNo: { contains: p.q, mode: "insensitive" } }, { customer: { name: { contains: p.q, mode: "insensitive" } } }] }
      : {}),
  };

  const [rows, total, approvedAgg, customers, currency] = await Promise.all([
    prisma.sale.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { customer: { select: { name: true } }, createdBy: { select: { name: true } } },
    }),
    prisma.sale.count({ where }),
    prisma.sale.aggregate({ where: { ...where, status: "APPROVED" }, _sum: { total: true, paidAmount: true }, _count: true }),
    prisma.customer.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    getCurrency(),
  ]);
  const approvedTotal = approvedAgg._sum.total ?? sum([]);
  const approvedPaid = approvedAgg._sum.paidAmount ?? sum([]);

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
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat label="Approved invoices (filtered)" value={String(approvedAgg._count)} />
        <Stat label="Sales value" value={formatCurrency(approvedTotal, currency)} />
        <Stat label="Paid at sale" value={formatCurrency(approvedPaid, currency)} />
      </div>
      <FilterBar
        action="/sales"
        values={p.raw}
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
            <th className={`${th} text-right`}>Paid</th>
            <th className={`${th} text-right`}>Due</th>
            <th className={th}>Entered by</th>
            <th className={th}>Status</th>
          </tr>
        }
        empty="No sales match these filters."
      >
        {rows.map((r) => (
          <tr key={r.id} className="hover:bg-slate-50">
            <td className={td}>{formatDate(r.entryDate)}</td>
            <td className={td}>
              <Link href={`/sales/${r.id}`} className="font-medium text-indigo-700 hover:underline">
                {r.invoiceNo ?? "View"}
              </Link>
            </td>
            <td className={td}>{r.customer.name}</td>
            <td className={tdNum}>{formatCurrency(r.total, currency)}</td>
            <td className={tdNum}>{formatCurrency(r.paidAmount, currency)}</td>
            <td className={tdNum}>{formatCurrency(r.total.minus(r.paidAmount), currency)}</td>
            <td className={td}>{r.createdBy.name}</td>
            <td className={td}>
              <StatusBadge status={r.status} />
            </td>
          </tr>
        ))}
      </Table>
      <Pager page={p.page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => pageHref("/sales", p.raw, n)} />
    </div>
  );
}
