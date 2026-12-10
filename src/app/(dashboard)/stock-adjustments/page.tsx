import Link from "next/link";
import { FileDown, FileSpreadsheet, PackagePlus, Plus, SlidersHorizontal } from "lucide-react";
import type { EntryStatus, Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO, type Decimal } from "@/lib/money";
import { canSeeCostOf, visibleEntriesWhere } from "@/lib/entries/access";
import { hasSqftSize, sqftOf } from "@/lib/entries/lines";
import { describeAdjustment } from "@/lib/adjustment-scenarios";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams } from "@/lib/entries/list-query";
import { PageHeader } from "@/components/page-header";
import { FilterBar, LinkButton, Pager, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { StatTile, StatusTabs } from "@/components/entries/list-kit";

type Item = { quantity: Decimal; unitsPerBox: Decimal; unitCost: Decimal | null; bucket: "SELLABLE" | "DAMAGED"; variant: { sqftPerBox: Decimal } };

/** Pieces and sq ft (items with a sq ft size) added and removed, and the value moved once costed. */
function tally(items: Item[]) {
  const t = { addPcs: ZERO, removePcs: ZERO, addSqft: ZERO, removeSqft: ZERO, hasSqft: false, value: ZERO, costed: true };
  for (const i of items) {
    const sqft = hasSqftSize(i.unitsPerBox, i.variant.sqftPerBox) ? sqftOf(i.quantity.abs(), i.unitsPerBox, i.variant.sqftPerBox) : null;
    if (sqft) t.hasSqft = true;
    if (i.quantity.isNegative()) {
      t.removePcs = t.removePcs.plus(i.quantity.abs());
      if (sqft) t.removeSqft = t.removeSqft.plus(sqft);
    } else {
      t.addPcs = t.addPcs.plus(i.quantity);
      if (sqft) t.addSqft = t.addSqft.plus(sqft);
    }
    if (i.unitCost) t.value = t.value.plus(i.unitCost.times(i.quantity));
    else t.costed = false;
  }
  return t;
}

const num = (x: Decimal) => x.toNumber().toLocaleString("en-US", { maximumFractionDigits: 2 });
const TYPES = [
  { value: "adjustment", label: "Adjustments" },
  { value: "opening", label: "Opening stock" },
];

export default async function AdjustmentsListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const canViewCost = hasPermission(session.user.role, "catalog:view_cost");
  const canCreate = hasPermission(session.user.role, "entries:create");
  const p = readListParams(await searchParams);
  const type = TYPES.some((t) => t.value === p.raw.type) ? p.raw.type : undefined;

  const base: Prisma.StockAdjustmentWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(type ? { isOpening: type === "opening" } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q ? { OR: [{ documentNo: { contains: p.q, mode: "insensitive" } }, { reason: { contains: p.q, mode: "insensitive" } }] } : {}),
  };
  const where: Prisma.StockAdjustmentWhereInput = { ...base, ...(p.status ? { status: p.status } : {}) };
  const itemSelect = { variantId: true, quantity: true, unitsPerBox: true, unitCost: true, bucket: true, variant: { select: { sqftPerBox: true } } } as const;

  const [rows, total, counts, approvedItems, currency] = await Promise.all([
    prisma.stockAdjustment.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { createdBy: { select: { name: true } }, items: { select: itemSelect } },
    }),
    prisma.stockAdjustment.count({ where }),
    prisma.stockAdjustment.groupBy({ by: ["status"], where: base, _count: true }),
    prisma.stockAdjustmentItem.findMany({
      where: { adjustment: { ...base, status: "APPROVED" } },
      select: { ...itemSelect, adjustment: { select: { isOpening: true } } },
    }),
    getCurrency(),
  ]);

  // Tiles count approved entries that match the filters. Opening stock is shown on its own.
  // Sellable stock only: the Damaged half of a "move to damaged" is not stock found.
  const normalItems = approvedItems.filter((i) => !i.adjustment.isOpening);
  const sellable = tally(normalItems.filter((i) => i.bucket === "SELLABLE"));
  const toDamaged = tally(normalItems.filter((i) => i.bucket === "DAMAGED"));
  const normal = tally(normalItems);
  const opening = tally(approvedItems.filter((i) => i.adjustment.isOpening));
  const hasOpening = approvedItems.some((i) => i.adjustment.isOpening);
  const pending = counts.find((c) => c.status === ("PENDING" as EntryStatus))?._count ?? 0;
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);
  const filtered = Boolean(p.q || p.status || type || p.raw.from || p.raw.to);
  const nothingYet = !filtered && counts.length === 0;
  const exportQs = new URLSearchParams(
    Object.entries(p.raw).filter((e): e is [string, string] => Boolean(e[1]) && ["status", "q", "type", "from", "to"].includes(e[0]))
  ).toString();
  const exportBtn = "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50";
  const withSqft = (pcs: Decimal, sqft: Decimal, has: boolean) => `${num(pcs)} pcs${has && sqft.gt(0) ? ` · ${num(sqft)} sq ft` : ""}`;

  return (
    <div>
      <PageHeader
        title="Stock Adjustments"
        description="Breakage, count corrections, moves to damaged stock and opening stock. Every entry needs a reason and approval."
        actions={
          canCreate || !nothingYet ? (
            <div className="flex flex-wrap gap-2">
              {!nothingYet && (
                <>
                  <a href={`/api/stock-adjustments/export?${exportQs ? `${exportQs}&` : ""}format=pdf`} className={exportBtn}>
                    <FileDown className="h-4 w-4" /> PDF
                  </a>
                  <a href={`/api/stock-adjustments/export${exportQs ? `?${exportQs}` : ""}`} className={exportBtn}>
                    <FileSpreadsheet className="h-4 w-4" /> Excel
                  </a>
                </>
              )}
              {canCreate && (
                <>
                  <LinkButton href="/stock-adjustments/new?opening=1" variant="secondary">
                    <PackagePlus className="h-4 w-4" /> Enter opening stock
                  </LinkButton>
                  <LinkButton href="/stock-adjustments/new">
                    <Plus className="h-4 w-4" /> New adjustment
                  </LinkButton>
                </>
              )}
            </div>
          ) : undefined
        }
      />

      {nothingYet ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
            <SlidersHorizontal className="h-6 w-6" />
          </span>
          <h2 className="mt-3 text-base font-semibold text-slate-900">No adjustments yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            Starting out? Enter the stock you already have as opening stock. Later, record breakage, shortages and count corrections here.
          </p>
          {canCreate && (
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Link href="/stock-adjustments/new?opening=1" className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800">
                <PackagePlus className="h-4 w-4" /> Enter opening stock
              </Link>
              <Link href="/stock-adjustments/new" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                <Plus className="h-4 w-4" /> New adjustment
              </Link>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className={`mb-5 grid gap-4 sm:grid-cols-2 ${canViewCost ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}>
            <StatTile
              label="Sellable stock removed"
              value={withSqft(sellable.removePcs, sellable.removeSqft, sellable.hasSqft)}
              hint={toDamaged.addPcs.gt(0) ? `${num(toDamaged.addPcs)} pcs of it moved to Damaged` : "Breakage and shortages"}
              tone={sellable.removePcs.gt(0) ? "amber" : undefined}
            />
            <StatTile
              label="Sellable stock added"
              value={withSqft(sellable.addPcs, sellable.addSqft, sellable.hasSqft)}
              hint={hasOpening ? `Corrections · plus opening stock ${withSqft(opening.addPcs, opening.addSqft, opening.hasSqft)}` : "Found or corrected"}
            />
            {canViewCost && (
              <StatTile
                label={normal.value.isNegative() ? "Loss in profit" : "Gain in profit"}
                value={money(normal.value.abs())}
                hint={hasOpening ? `Opening stock ${money(opening.value)} is not counted` : "Value of approved adjustments"}
                tone={normal.value.isNegative() ? "amber" : normal.value.gt(0) ? "green" : undefined}
              />
            )}
            <StatTile label="Waiting for approval" value={String(pending)} hint={pending ? "Stock changes once approved" : "Nothing waiting"} tone={pending ? "amber" : undefined} />
          </div>

          <StatusTabs path="/stock-adjustments" raw={p.raw} current={p.status} counts={counts} />

          <FilterBar
            action="/stock-adjustments"
            values={p.raw}
            statuses={false}
            search="Adjustment no. or reason"
            selects={[{ name: "type", label: "Type", options: TYPES }]}
          />

          <Table
            head={
              <tr>
                <th className={th}>Date</th>
                <th className={th}>Adjustment</th>
                <th className={th}>Reason</th>
                <th className={`${th} text-right`}>Change</th>
                {canViewCost && <th className={`${th} text-right`}>Value</th>}
                <th className={th}>Status</th>
                <th className={th}>Entered by</th>
              </tr>
            }
            empty={filtered ? "No adjustments match these filters." : "No adjustments yet."}
          >
            {rows.map((r) => {
              const t = tally(r.items);
              const live = r.status === "APPROVED" || r.status === "PENDING";
              const muted = live ? "" : "text-slate-400";
              const Icon = r.isOpening ? PackagePlus : SlidersHorizontal;
              return (
                <tr key={r.id} className={`hover:bg-slate-50 ${live ? "" : "bg-slate-50/40"}`}>
                  <td className={`${td} whitespace-nowrap ${live ? "text-slate-600" : muted}`}>{formatDate(r.entryDate)}</td>
                  <td className={td}>
                    <Link href={`/stock-adjustments/${r.id}`} className="group flex items-center gap-2.5">
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                          !live ? "bg-slate-100 text-slate-400" : r.isOpening ? "bg-emerald-50 text-emerald-600" : "bg-indigo-50 text-indigo-600"
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <span>
                        <span className={`block font-mono text-sm font-semibold group-hover:underline ${live ? "text-indigo-700" : "text-slate-500"}`}>
                          {r.documentNo ?? "Draft"}
                        </span>
                        <span className="block text-xs text-slate-400">{describeAdjustment(r.items, r.isOpening) ?? "Adjustment"}</span>
                      </span>
                    </Link>
                  </td>
                  <td className={`${td} max-w-xs ${muted}`}>
                    <span className={`block truncate ${live ? "text-slate-800" : ""}`}>{r.reason}</span>
                    <span className="block text-xs text-slate-400">
                      {(() => {
                        // A move or replacement is two lines for one product: count products.
                        const products = new Set(r.items.map((i) => i.variantId)).size;
                        return `${products} product${products === 1 ? "" : "s"}`;
                      })()}
                      {r.note ? ` · ${r.note}` : ""}
                    </span>
                  </td>
                  <td className={`${tdNum} whitespace-nowrap`}>
                    {t.addPcs.gt(0) && (
                      <span className={`block font-semibold ${live ? "text-emerald-700" : muted}`}>
                        +{num(t.addPcs)} pcs
                        {t.addSqft.gt(0) && <span className="ml-1 text-xs font-medium">· {num(t.addSqft)} sq ft</span>}
                      </span>
                    )}
                    {t.removePcs.gt(0) && (
                      <span className={`block font-semibold ${live ? "text-red-700" : muted}`}>
                        −{num(t.removePcs)} pcs
                        {t.removeSqft.gt(0) && <span className="ml-1 text-xs font-medium">· {num(t.removeSqft)} sq ft</span>}
                      </span>
                    )}
                  </td>
                  {canViewCost && (
                    <td className={`${tdNum} ${muted}`}>
                      {!canSeeCostOf(viewer, r) || !t.costed ? (
                        <span className="text-xs text-slate-400">{r.status === "PENDING" ? "on approval" : "—"}</span>
                      ) : r.isOpening ? (
                        <>
                          <span className="font-semibold text-slate-800">{money(t.value)}</span>
                          <span className="block text-xs text-slate-400">not in profit</span>
                        </>
                      ) : (
                        <span className={`font-semibold ${!live ? "" : t.value.isNegative() ? "text-red-700" : t.value.gt(0) ? "text-emerald-700" : "text-slate-700"}`}>
                          {t.value.isNegative() ? "−" : t.value.gt(0) ? "+" : ""}
                          {money(t.value.abs())}
                        </span>
                      )}
                    </td>
                  )}
                  <td className={td}>
                    <StatusBadge status={r.status} />
                  </td>
                  <td className={`${td} text-slate-500`}>{r.createdBy.name}</td>
                </tr>
              );
            })}
          </Table>
          <Pager page={p.page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => pageHref("/stock-adjustments", p.raw, n)} />
        </>
      )}
    </div>
  );
}
