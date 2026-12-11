import Link from "next/link";
import { Archive, FileDown, FileSpreadsheet, PackagePlus, Plus } from "lucide-react";
import type { EntryStatus, Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO, sum, type Decimal } from "@/lib/money";
import { unpaidByPurchase } from "@/lib/company";
import { supplierBalances } from "@/lib/finance";
import { canSeeCostOf, visibleEntriesWhere } from "@/lib/entries/access";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams } from "@/lib/entries/list-query";
import { PageHeader } from "@/components/page-header";
import { FilterBar, LinkButton, Pager, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { StatTile, StatusTabs } from "@/components/entries/list-kit";
import { StockInRowActions } from "./row-actions";

const pcs = (n: number) => `${n.toLocaleString("en-US")} pc${n === 1 ? "" : "s"}`;

export default async function StockInListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const canViewCost = hasPermission(session.user.role, "catalog:view_cost");
  const isAdmin = session.user.role === "ADMIN";
  const canCreate = hasPermission(session.user.role, "entries:create");
  const canArchive = hasPermission(session.user.role, "history:view_all");
  const p = readListParams(await searchParams);
  const supplierId = p.raw.supplierId;

  const base: Prisma.StockInWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(supplierId ? { supplierId } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q ? { OR: [{ documentNo: { contains: p.q, mode: "insensitive" } }, { supplierRef: { contains: p.q, mode: "insensitive" } }] } : {}),
  };
  const where: Prisma.StockInWhereInput = { ...base, ...(p.status ? { status: p.status } : {}) };
  const approved: Prisma.StockInWhereInput = { ...base, status: "APPROVED" };

  const [rows, total, counts, approvedSum, approvedPieces, suppliers, currency] = await Promise.all([
    prisma.stockIn.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { supplier: { select: { name: true } }, createdBy: { select: { name: true } }, _count: { select: { items: true } } },
    }),
    prisma.stockIn.count({ where }),
    prisma.stockIn.groupBy({ by: ["status"], where: base, _count: true }),
    prisma.stockIn.aggregate({ where: approved, _sum: { subtotal: true, transportCost: true }, _count: true }),
    prisma.stockInItem.aggregate({ where: { stockIn: approved }, _sum: { quantity: true } }),
    prisma.supplier.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    getCurrency(),
  ]);

  const pageSuppliers = [...new Set(rows.filter((r) => r.status === "APPROVED").map((r) => r.supplierId))];
  const [piecesByEntry, balances, allPurchases] = await Promise.all([
    prisma.stockInItem.groupBy({ by: ["stockInId"], where: { stockInId: { in: rows.map((r) => r.id) } }, _sum: { quantity: true } }),
    canViewCost ? supplierBalances() : Promise.resolve(null),
    canViewCost && pageSuppliers.length
      ? prisma.stockIn.findMany({ where: { status: "APPROVED", supplierId: { in: pageSuppliers } }, select: { id: true, supplierId: true, entryDate: true, subtotal: true } })
      : Promise.resolve([]),
  ]);
  const piecesOf = new Map(piecesByEntry.map((g) => [g.stockInId, g._sum.quantity?.toNumber() ?? 0]));

  // What is still unpaid on each delivery: all money paid settles the oldest deliveries first.
  const unpaid = new Map<string, Decimal>();
  for (const sid of pageSuppliers) {
    const b = balances?.get(sid);
    if (!b) continue;
    const list = allPurchases.filter((x) => x.supplierId === sid).map((x) => ({ id: x.id, date: x.entryDate, amount: x.subtotal }));
    for (const [id, left] of unpaidByPurchase(b.opening, list, b.paid.plus(b.discounts))) unpaid.set(id, left);
  }

  const single = suppliers.length <= 1;
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);
  const pending = counts.find((c) => c.status === ("PENDING" as EntryStatus))?._count ?? 0;
  const owed = balances ? sum([...balances.values()].map((b) => b.payable)) : ZERO;
  const filtered = Boolean(p.q || supplierId || p.status || p.raw.from || p.raw.to);
  const nothingYet = !filtered && counts.length === 0;
  const exportQs = new URLSearchParams(
    Object.entries(p.raw).filter((e): e is [string, string] => Boolean(e[1]) && ["status", "q", "supplierId", "from", "to"].includes(e[0]))
  ).toString();
  const exportBtn = "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50";

  return (
    <div>
      <PageHeader
        title="Stock In"
        description={`Deliveries received from ${single && suppliers[0] ? suppliers[0].name : "the company"}. Stock increases only when an entry is approved.`}
        actions={
          canCreate || canArchive || !nothingYet ? (
            <div className="flex flex-wrap gap-2">
              {!nothingYet && (
                <>
                  <a href={`/api/stock-in/export?${exportQs ? `${exportQs}&` : ""}format=pdf`} className={exportBtn}>
                    <FileDown className="h-4 w-4" /> PDF
                  </a>
                  <a href={`/api/stock-in/export${exportQs ? `?${exportQs}` : ""}`} className={exportBtn}>
                    <FileSpreadsheet className="h-4 w-4" /> Excel
                  </a>
                </>
              )}
              {canArchive && (
                <LinkButton href="/stock-in/archive" variant="secondary">
                  <Archive className="h-4 w-4" /> Archive
                </LinkButton>
              )}
              {canCreate && (
                <LinkButton href="/stock-in/new">
                  <Plus className="h-4 w-4" /> New stock in
                </LinkButton>
              )}
            </div>
          ) : undefined
        }
      />

      {nothingYet ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
            <PackagePlus className="h-6 w-6" />
          </span>
          <h2 className="mt-3 text-base font-semibold text-slate-900">No deliveries recorded yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">When goods arrive from the company, record them here. Stock goes up as soon as the entry is approved.</p>
          {canCreate && (
            <Link href="/stock-in/new" className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800">
              <Plus className="h-4 w-4" /> Record first delivery
            </Link>
          )}
        </div>
      ) : (
        <>
          <div className={`mb-5 grid gap-4 sm:grid-cols-2 ${canViewCost ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}>
            {canViewCost && (
              <StatTile
                label="Purchases"
                value={money(approvedSum._sum.subtotal ?? ZERO)}
                hint={`${approvedSum._count} approved deliver${approvedSum._count === 1 ? "y" : "ies"}${approvedSum._sum.transportCost?.gt(0) ? ` · transport ${money(approvedSum._sum.transportCost)}` : ""}`}
              />
            )}
            <StatTile label="Pieces received" value={(approvedPieces._sum.quantity?.toNumber() ?? 0).toLocaleString("en-US")} hint={canViewCost ? "In approved deliveries" : `${approvedSum._count} approved deliver${approvedSum._count === 1 ? "y" : "ies"}`} />
            {canViewCost &&
              (owed.lt(0) ? (
                <StatTile label="Advance with company" value={money(owed.negated())} hint="Used up by the next deliveries" tone="green" />
              ) : (
                <StatTile label="Owed to company" value={money(owed)} hint={owed.gt(0) ? "All deliveries and payments to date" : "Nothing owed"} tone={owed.gt(0) ? "amber" : "green"} />
              ))}
            <StatTile label="Waiting for approval" value={String(pending)} hint="Not yet added to stock" tone={pending ? "amber" : undefined} />
          </div>

          <StatusTabs path="/stock-in" raw={p.raw} current={p.status} counts={counts} />

          <FilterBar
            action="/stock-in"
            values={p.raw}
            statuses={false}
            search="GRN no. or company invoice no."
            selects={single ? [] : [{ name: "supplierId", label: "Supplier", options: suppliers.map((s) => ({ value: s.id, label: s.name })) }]}
          />

          <Table
            head={
              <tr>
                <th className={th}>Date</th>
                <th className={th}>GRN</th>
                {!single && <th className={th}>Supplier</th>}
                <th className={th}>Products</th>
                {canViewCost && <th className={`${th} text-right`}>Goods value</th>}
                {canViewCost && <th className={`${th} text-right`}>Paid on delivery</th>}
                {canViewCost && <th className={`${th} text-right`}>Still unpaid</th>}
                <th className={th}>Status</th>
                <th className={th}>Entered by</th>
                <th className={`${th} w-24 text-right`}><span className="sr-only">Actions</span></th>
              </tr>
            }
            empty={filtered ? "No deliveries match these filters." : "No deliveries yet."}
          >
            {rows.map((r) => {
              const showCost = canSeeCostOf(viewer, r);
              const live = r.status === "APPROVED" || r.status === "PENDING";
              const left = unpaid.get(r.id) ?? r.subtotal.minus(r.paidAmount).minus(r.discount);
              const muted = live ? "" : "text-slate-400";
              return (
                <tr key={r.id} className={`hover:bg-slate-50 ${live ? "" : "bg-slate-50/40"}`}>
                  <td className={`${td} whitespace-nowrap ${live ? "text-slate-600" : muted}`}>{formatDate(r.entryDate)}</td>
                  <td className={td}>
                    <Link href={`/stock-in/${r.id}`} className={`font-mono text-sm font-semibold hover:underline ${live ? "text-indigo-700" : "text-slate-500"}`}>
                      {r.documentNo ?? "Draft"}
                    </Link>
                    {r.supplierRef && <span className="block text-xs text-slate-400">Invoice {r.supplierRef}</span>}
                  </td>
                  {!single && <td className={`${td} ${muted}`}>{r.supplier.name}</td>}
                  <td className={`${td} ${muted}`}>
                    <span className={live ? "font-medium text-slate-800" : ""}>{pcs(piecesOf.get(r.id) ?? 0)}</span>
                    <span className="block text-xs text-slate-400">
                      {r._count.items} product{r._count.items === 1 ? "" : "s"}
                    </span>
                  </td>
                  {canViewCost && <td className={`${tdNum} font-semibold ${muted}`}>{showCost ? money(r.subtotal) : "—"}</td>}
                  {canViewCost && <td className={`${tdNum} ${muted}`}>{showCost ? (r.paidAmount.gt(0) ? money(r.paidAmount) : <span className="text-slate-300">—</span>) : "—"}</td>}
                  {canViewCost && (
                    <td className={tdNum}>
                      {!showCost || !live ? (
                        <span className="text-slate-300">—</span>
                      ) : left.gt(0) ? (
                        <span className="font-semibold text-amber-700">{money(left)}</span>
                      ) : (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700">Paid</span>
                      )}
                    </td>
                  )}
                  <td className={td}>
                    <StatusBadge status={r.status} />
                  </td>
                  <td className={`${td} text-slate-500`}>{r.createdBy.name}</td>
                  <td className={`${td} py-2`}>
                    <StockInRowActions id={r.id} label={r.documentNo ?? "this stock in"} status={r.status} canDelete={isAdmin} />
                  </td>
                </tr>
              );
            })}
          </Table>
          <Pager page={p.page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => pageHref("/stock-in", p.raw, n)} />
        </>
      )}
    </div>
  );
}
