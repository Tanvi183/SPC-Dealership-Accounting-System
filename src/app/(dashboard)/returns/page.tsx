import Link from "next/link";
import { Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { visibleEntriesWhere } from "@/lib/entries/access";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams } from "@/lib/entries/list-query";
import { REFUND_LABEL } from "@/lib/modules/returns";
import { PageHeader } from "@/components/page-header";
import { FilterBar, LinkButton, Pager, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";

export default async function ReturnsListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const p = readListParams(await searchParams);

  const where: Prisma.SaleReturnWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(p.status ? { status: p.status } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q
      ? {
          OR: [
            { documentNo: { contains: p.q, mode: "insensitive" } },
            { sale: { invoiceNo: { contains: p.q, mode: "insensitive" } } },
            { customer: { name: { contains: p.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  const [rows, total, currency] = await Promise.all([
    prisma.saleReturn.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { customer: { select: { name: true } }, sale: { select: { invoiceNo: true } }, createdBy: { select: { name: true } } },
    }),
    prisma.saleReturn.count({ where }),
    getCurrency(),
  ]);

  return (
    <div>
      <PageHeader
        title="Product Returns"
        description="Returns are linked to an approved invoice. Good items go back to sellable stock, damaged items to the damaged bucket."
        actions={
          hasPermission(session.user.role, "entries:create") ? (
            <LinkButton href="/returns/new">
              <Plus className="h-4 w-4" /> New return
            </LinkButton>
          ) : undefined
        }
      />
      <FilterBar action="/returns" values={p.raw} search="Return no., invoice no. or customer" />
      <Table
        head={
          <tr>
            <th className={th}>Date</th>
            <th className={th}>Return</th>
            <th className={th}>Invoice</th>
            <th className={th}>Customer</th>
            <th className={th}>Refund</th>
            <th className={`${th} text-right`}>Value</th>
            <th className={th}>Entered by</th>
            <th className={th}>Status</th>
          </tr>
        }
        empty="No returns match these filters."
      >
        {rows.map((r) => (
          <tr key={r.id} className="hover:bg-slate-50">
            <td className={td}>{formatDate(r.entryDate)}</td>
            <td className={td}>
              <Link href={`/returns/${r.id}`} className="font-medium text-indigo-700 hover:underline">
                {r.documentNo ?? "View"}
              </Link>
            </td>
            <td className={td}>{r.sale.invoiceNo ?? "—"}</td>
            <td className={td}>{r.customer.name}</td>
            <td className={td}>{REFUND_LABEL[r.refundType]}</td>
            <td className={tdNum}>{formatCurrency(r.total, currency)}</td>
            <td className={td}>{r.createdBy.name}</td>
            <td className={td}>
              <StatusBadge status={r.status} />
            </td>
          </tr>
        ))}
      </Table>
      <Pager page={p.page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => pageHref("/returns", p.raw, n)} />
    </div>
  );
}
