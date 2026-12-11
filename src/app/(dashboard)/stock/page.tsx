import Link from "next/link";
import { FileDown, FileSpreadsheet } from "lucide-react";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency } from "@/lib/format";
import { formatLowStockLevel, formatPieces } from "@/lib/ledger";
import { describeAttributes } from "@/lib/stock-lookup";
import { loadStockList, readStockFilters } from "@/lib/stock-list";
import { PageHeader } from "@/components/page-header";
import { SqftBadge, piecesToSqft } from "@/components/sqft-badge";
import { LinkButton, Pager, Stat, Table, td, tdNum, th } from "@/components/entries/ui";

const PAGE = 100;

/**
 * Current stock, computed only from approved ledger movements (stock is never edited directly).
 * Value (moving-average cost) is shown only to cost viewers.
 */
export default async function StockPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const sp = await searchParams;
  const f = readStockFilters(sp);
  const { q, filter, categoryId } = f;
  const page = Math.max(1, Number(sp.page) || 1);
  const canCost = hasPermission(session.user.role, "catalog:view_cost");

  const [{ rows, totals }, categories, currency] = await Promise.all([
    loadStockList(f),
    prisma.category.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    getCurrency(),
  ]);
  const { sellValue: totalSellValue, dmgValue: totalDmgValue, lowCount, pieces: totalPcs, sqft: totalSqft } = totals;
  const shown = rows.slice((page - 1) * PAGE, page * PAGE);
  const raw = { q, filter, categoryId };
  const href = (n: number) => {
    const u = new URLSearchParams(Object.entries({ ...raw, page: String(n) }).filter(([, v]) => v) as [string, string][]);
    return `/stock?${u.toString()}`;
  };
  // The PDF / Excel export takes the same filters as the list.
  const exportQs = new URLSearchParams(Object.entries(raw).filter(([, v]) => v) as [string, string][]).toString();
  const exportBtn = "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50";
  const input = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm";

  return (
    <div>
      <PageHeader
        title="Current Stock"
        description="Balances are the sum of approved stock movements. Change stock with Stock In, Sales, Returns or Adjustments."
        actions={
          <>
            {rows.length > 0 && (
              <>
                <a href={`/api/stock/export?${exportQs ? `${exportQs}&` : ""}format=pdf`} className={exportBtn}>
                  <FileDown className="h-4 w-4" /> PDF
                </a>
                <a href={`/api/stock/export${exportQs ? `?${exportQs}` : ""}`} className={exportBtn}>
                  <FileSpreadsheet className="h-4 w-4" /> Excel
                </a>
              </>
            )}
            {hasPermission(session.user.role, "entries:create") && (
              <LinkButton href="/stock-adjustments/new" variant="secondary">
                New adjustment
              </LinkButton>
            )}
          </>
        }
      />
      <div className={`mb-4 grid gap-3 sm:grid-cols-3 ${canCost ? "lg:grid-cols-5" : ""}`}>
        <Stat label="Products listed" value={String(rows.length)} />
        <Stat label="Sellable stock" value={formatPieces(totalPcs)} extra={totals.hasSqft ? <SqftBadge sqft={totalSqft} inline /> : undefined} />
        <Stat label="Low stock" value={String(lowCount)} tone={lowCount ? "amber" : undefined} />
        {canCost && <Stat label="Sellable stock value" value={formatCurrency(totalSellValue, currency)} />}
        {canCost && <Stat label="Damaged stock value" value={formatCurrency(totalDmgValue, currency)} tone={totalDmgValue.gt(0) ? "red" : undefined} />}
      </div>
      <form method="GET" className="mb-4 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-4">
        <label className="text-xs font-medium text-slate-700 sm:col-span-2">
          SKU, product code or name
          <input name="q" defaultValue={q} className={input} />
        </label>
        <label className="text-xs font-medium text-slate-700">
          Show
          <select name="filter" defaultValue={filter} className={input}>
            <option value="">All</option>
            <option value="instock">In stock</option>
            <option value="low">Low stock</option>
            <option value="out">Out of stock</option>
            <option value="damaged">Has damaged stock</option>
          </select>
        </label>
        <label className="text-xs font-medium text-slate-700">
          Category
          <select name="categoryId" defaultValue={categoryId} className={input}>
            <option value="">All</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-2 sm:col-span-4">
          <button className="rounded-lg bg-slate-900 px-4 py-1.5 text-sm font-semibold text-white hover:bg-slate-800">Filter</button>
          <Link href="/stock" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">
            Reset
          </Link>
        </div>
      </form>
      <Table
        head={
          <tr>
            <th className={th}>SKU</th>
            <th className={th}>Product</th>
            <th className={`${th} text-right`}>Sellable</th>
            {canCost && <th className={`${th} text-right`}>Value</th>}
            <th className={`${th} text-right`}>Damaged</th>
            <th className={`${th} text-right`}>Low level</th>
            <th className={th}>Status</th>
          </tr>
        }
        empty="No products match these filters."
      >
        {shown.map((r) => (
          <tr key={r.id} className="hover:bg-slate-50">
            <td className={td}>
              <Link href={`/stock/${r.id}`} className="font-mono text-xs font-semibold text-indigo-700 hover:underline">
                {r.sku}
              </Link>
            </td>
            <td className={td}>
              {r.product.name}
              <span className="block text-xs text-slate-500">
                {r.product.category.name}
                {describeAttributes(r.attributes) ? ` · ${describeAttributes(r.attributes)}` : ""}
              </span>
            </td>
            <td className={tdNum}>
              {formatPieces(r.sellQty)}
              {r.sqftSize && <SqftBadge sqft={piecesToSqft(r.sellQty.toNumber(), r.sqftSize)} />}
            </td>
            {canCost && <td className={tdNum}>{formatCurrency(r.sellValue, currency)}</td>}
            <td className={tdNum}>
              {r.dmgQty.isZero() ? "—" : formatPieces(r.dmgQty)}
              {r.sqftSize && !r.dmgQty.isZero() && <SqftBadge sqft={piecesToSqft(r.dmgQty.toNumber(), r.sqftSize)} />}
            </td>
            <td className={tdNum}>{formatLowStockLevel(r)}</td>
            <td className={td}>
              {r.status === "FIX_UNITS" ? (
                <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Fix pcs/box</span>
              ) : r.status === "INACTIVE" ? (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">Inactive</span>
              ) : r.status === "OUT" ? (
                <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Out</span>
              ) : r.status === "LOW" ? (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Low</span>
              ) : (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">In stock</span>
              )}
            </td>
          </tr>
        ))}
      </Table>
      <Pager page={page} pageSize={PAGE} total={rows.length} hrefFor={href} />
    </div>
  );
}
