import Link from "next/link";
import { Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { canSeeCostOf, visibleEntriesWhere } from "@/lib/entries/access";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams } from "@/lib/entries/list-query";
import { PageHeader } from "@/components/page-header";
import { FilterBar, LinkButton, Pager, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";

export default async function StockInListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const p = readListParams(await searchParams);
  const supplierId = p.raw.supplierId;

  const where: Prisma.StockInWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(p.status ? { status: p.status } : {}),
    ...(supplierId ? { supplierId } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q ? { OR: [{ documentNo: { contains: p.q, mode: "insensitive" } }, { supplierRef: { contains: p.q, mode: "insensitive" } }] } : {}),
  };

  const [rows, total, suppliers, currency] = await Promise.all([
    prisma.stockIn.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { supplier: { select: { name: true } }, createdBy: { select: { name: true } }, _count: { select: { items: true } } },
    }),
    prisma.stockIn.count({ where }),
    prisma.supplier.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    getCurrency(),
  ]);

  return (
    <div>
      <PageHeader
        title="Stock In"
        description="Purchases from the factory. Stock increases only when an entry is approved."
        actions={
          hasPermission(session.user.role, "entries:create") ? (
            <LinkButton href="/stock-in/new">
              <Plus className="h-4 w-4" /> New stock in
            </LinkButton>
          ) : undefined
        }
      />
      <FilterBar
        action="/stock-in"
        values={p.raw}
        search="GRN no. or supplier invoice"
        selects={[{ name: "supplierId", label: "Supplier", options: suppliers.map((s) => ({ value: s.id, label: s.name })) }]}
      />
      <Table
        head={
          <tr>
            <th className={th}>Date</th>
            <th className={th}>GRN</th>
            <th className={th}>Supplier</th>
            <th className={th}>Lines</th>
            <th className={`${th} text-right`}>Goods total</th>
            <th className={`${th} text-right`}>Paid</th>
            <th className={th}>Entered by</th>
            <th className={th}>Status</th>
          </tr>
        }
        empty="No stock in entries match these filters."
      >
        {rows.map((r) => {
          const showCost = canSeeCostOf(viewer, r);
          return (
            <tr key={r.id} className="hover:bg-slate-50">
              <td className={td}>{formatDate(r.entryDate)}</td>
              <td className={td}>
                <Link href={`/stock-in/${r.id}`} className="font-medium text-indigo-700 hover:underline">
                  {r.documentNo ?? "View"}
                </Link>
                {r.supplierRef && <span className="block text-xs text-slate-500">Inv {r.supplierRef}</span>}
              </td>
              <td className={td}>{r.supplier.name}</td>
              <td className={td}>{r._count.items}</td>
              <td className={tdNum}>{showCost ? formatCurrency(r.subtotal, currency) : "—"}</td>
              <td className={tdNum}>{showCost ? formatCurrency(r.paidAmount, currency) : "—"}</td>
              <td className={td}>{r.createdBy.name}</td>
              <td className={td}>
                <StatusBadge status={r.status} />
              </td>
            </tr>
          );
        })}
      </Table>
      <Pager page={p.page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => pageHref("/stock-in", p.raw, n)} />
    </div>
  );
}
