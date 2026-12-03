import Link from "next/link";
import { Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { formatDate } from "@/lib/format";
import { visibleEntriesWhere } from "@/lib/entries/access";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams } from "@/lib/entries/list-query";
import { PageHeader } from "@/components/page-header";
import { FilterBar, LinkButton, Pager, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";

export default async function AdjustmentsListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const p = readListParams(await searchParams);
  const where: Prisma.StockAdjustmentWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(p.status ? { status: p.status } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q ? { OR: [{ documentNo: { contains: p.q, mode: "insensitive" } }, { reason: { contains: p.q, mode: "insensitive" } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.stockAdjustment.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { createdBy: { select: { name: true } }, _count: { select: { items: true } } },
    }),
    prisma.stockAdjustment.count({ where }),
  ]);

  return (
    <div>
      <PageHeader
        title="Stock Adjustments"
        description="Breakage, count corrections and moves to damaged stock. Every adjustment needs a reason and approval."
        actions={
          hasPermission(session.user.role, "entries:create") ? (
            <LinkButton href="/stock-adjustments/new">
              <Plus className="h-4 w-4" /> New adjustment
            </LinkButton>
          ) : undefined
        }
      />
      <FilterBar action="/stock-adjustments" values={p.raw} search="Adjustment no. or reason" />
      <Table
        head={
          <tr>
            <th className={th}>Date</th>
            <th className={th}>Adjustment</th>
            <th className={th}>Reason</th>
            <th className={`${th} text-right`}>Lines</th>
            <th className={th}>Entered by</th>
            <th className={th}>Status</th>
          </tr>
        }
        empty="No adjustments match these filters."
      >
        {rows.map((r) => (
          <tr key={r.id} className="hover:bg-slate-50">
            <td className={td}>{formatDate(r.entryDate)}</td>
            <td className={td}>
              <Link href={`/stock-adjustments/${r.id}`} className="font-medium text-indigo-700 hover:underline">
                {r.documentNo ?? "View"}
              </Link>
            </td>
            <td className={td}>{r.reason}</td>
            <td className={tdNum}>{r._count.items}</td>
            <td className={td}>{r.createdBy.name}</td>
            <td className={td}>
              <StatusBadge status={r.status} />
            </td>
          </tr>
        ))}
      </Table>
      <Pager page={p.page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => pageHref("/stock-adjustments", p.raw, n)} />
    </div>
  );
}
