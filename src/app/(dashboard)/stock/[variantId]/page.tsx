import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO, dec } from "@/lib/money";
import { formatPieces } from "@/lib/ledger";
import { describeAttributes } from "@/lib/stock-lookup";
import { PageHeader } from "@/components/page-header";
import { SqftBadge, piecesToSqft, usesSqft } from "@/components/sqft-badge";
import { Card, Pager, Stat, Table, td, tdNum, th } from "@/components/entries/ui";

const PAGE = 100;

const SOURCE_HREF: Record<string, string> = {
  StockIn: "/stock-in",
  Sale: "/sales",
  SaleReturn: "/returns",
  StockAdjustment: "/stock-adjustments",
};

const TYPE_LABEL: Record<string, string> = {
  STOCK_IN: "Stock in",
  SALE: "Sale",
  RETURN_GOOD: "Return (good)",
  RETURN_DAMAGED: "Return (damaged)",
  ADJUSTMENT: "Adjustment",
  OPENING: "Opening",
  REVERSAL: "Reversal",
};

/** Movement ledger for one variant, oldest first with a running balance per bucket. */
export default async function VariantLedgerPage({
  params,
  searchParams,
}: {
  params: Promise<{ variantId: string }>;
  searchParams: Promise<{ page?: string; bucket?: string }>;
}) {
  const session = await requirePagePermission("catalog:view");
  const { variantId } = await params;
  const sp = await searchParams;
  const bucket = sp.bucket === "DAMAGED" ? "DAMAGED" : "SELLABLE";
  const page = Math.max(1, Number(sp.page) || 1);
  const canCost = hasPermission(session.user.role, "catalog:view_cost");

  const variant = await prisma.variant.findUnique({
    where: { id: variantId },
    select: {
      id: true,
      sku: true,
      attributes: true,
      unitsPerBox: true,
      sqftPerBox: true,
      lowStockLevel: true,
      product: { select: { name: true, code: true } },
    },
  });
  if (!variant) notFound();

  const [movements, batches, currency] = await Promise.all([
    prisma.stockMovement.findMany({
      where: { variantId, bucket },
      orderBy: [{ movementDate: "asc" }, { createdAt: "asc" }],
      select: { id: true, type: true, batch: true, quantity: true, unitCost: true, sourceType: true, sourceId: true, movementDate: true },
    }),
    prisma.stockMovement.groupBy({ by: ["batch", "bucket"], where: { variantId }, _sum: { quantity: true } }),
    getCurrency(),
  ]);

  let running = ZERO;
  const withBalance = movements.map((m) => {
    running = running.plus(m.quantity);
    return { ...m, balance: running };
  });
  // newest first for reading
  withBalance.reverse();
  const shown = withBalance.slice((page - 1) * PAGE, page * PAGE);
  const sellable = batches.filter((b) => b.bucket === "SELLABLE").reduce((a, b) => a.plus(dec(b._sum.quantity ?? 0)), ZERO);
  const damaged = batches.filter((b) => b.bucket === "DAMAGED").reduce((a, b) => a.plus(dec(b._sum.quantity ?? 0)), ZERO);

  // Batches are optional: show the column only when a line has one.
  const hasBatch = movements.some((x) => Boolean(x.batch));
  const size = { sqftPerBox: Number(variant.sqftPerBox), unitsPerBox: Number(variant.unitsPerBox) };
  const sqftOfPcs = (pcs: { toNumber(): number }) => (usesSqft(size) ? piecesToSqft(pcs.toNumber(), size) : null);
  const sellSqft = sqftOfPcs(sellable);
  const dmgSqft = damaged.isZero() ? null : sqftOfPcs(damaged);
  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader
        title={`Stock ledger · ${variant.sku}`}
        description={`${variant.product.name}${describeAttributes(variant.attributes) ? ` · ${describeAttributes(variant.attributes)}` : ""}`}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Sellable" value={formatPieces(sellable)} extra={sellSqft !== null ? <SqftBadge sqft={sellSqft} inline /> : undefined} />
        <Stat
          label="Damaged"
          value={formatPieces(damaged)}
          tone={damaged.gt(0) ? "red" : undefined}
          extra={dmgSqft !== null ? <SqftBadge sqft={dmgSqft} inline /> : undefined}
        />
        <Stat label="Pieces per box" value={variant.unitsPerBox.toString()} />
      </div>
      <Card title="By batch">
        <div className="flex flex-wrap gap-2 text-sm">
          {batches.filter((b) => !dec(b._sum.quantity ?? 0).isZero()).length === 0 && <span className="text-slate-500">No stock.</span>}
          {batches
            .filter((b) => !dec(b._sum.quantity ?? 0).isZero())
            .map((b) => {
              const qty = dec(b._sum.quantity ?? 0);
              const sq = sqftOfPcs(qty);
              return (
                <span key={`${b.batch}|${b.bucket}`} className="inline-flex items-center rounded-lg border border-slate-200 px-2.5 py-1">
                  {b.batch || "no batch"} · {b.bucket === "SELLABLE" ? "sellable" : "damaged"}:&nbsp;
                  <span className="font-semibold">{formatPieces(qty)}</span>
                  {sq !== null && <SqftBadge sqft={sq} inline />}
                </span>
              );
            })}
        </div>
      </Card>
      <div className="flex gap-2 text-sm">
        {(["SELLABLE", "DAMAGED"] as const).map((b) => (
          <Link
            key={b}
            href={`/stock/${variant.id}?bucket=${b}`}
            className={`rounded-lg px-3 py-1.5 font-medium ${bucket === b ? "bg-slate-900 text-white" : "border border-slate-300 text-slate-700 hover:bg-slate-50"}`}
          >
            {b === "SELLABLE" ? "Sellable" : "Damaged"}
          </Link>
        ))}
      </div>
      <Table
        head={
          <tr>
            <th className={th}>Date</th>
            <th className={th}>Type</th>
            {hasBatch && <th className={th}>Batch</th>}
            <th className={`${th} text-right`}>Change</th>
            {canCost && <th className={`${th} text-right`}>Cost / pc</th>}
            <th className={`${th} text-right`}>Balance</th>
            <th className={th}>Document</th>
          </tr>
        }
        empty="No movements yet."
      >
        {shown.map((m) => (
          <tr key={m.id}>
            <td className={td}>{formatDate(m.movementDate)}</td>
            <td className={td}>{TYPE_LABEL[m.type] ?? m.type}</td>
            {hasBatch && <td className={td}>{m.batch || "—"}</td>}
            <td className={`${tdNum} ${m.quantity.isNegative() ? "text-red-700" : "text-emerald-700"}`}>
              {m.quantity.isNegative() ? "−" : "+"}
              {formatPieces(m.quantity.abs())}
            </td>
            {canCost && <td className={tdNum}>{formatCurrency(m.unitCost, currency)}</td>}
            <td className={tdNum}>{formatPieces(m.balance)}</td>
            <td className={td}>
              {SOURCE_HREF[m.sourceType] ? (
                <Link href={`${SOURCE_HREF[m.sourceType]}/${m.sourceId}`} className="text-indigo-700 hover:underline">
                  Open
                </Link>
              ) : (
                m.sourceType
              )}
            </td>
          </tr>
        ))}
      </Table>
      <Pager page={page} pageSize={PAGE} total={withBalance.length} hrefFor={(n) => `/stock/${variant.id}?bucket=${bucket}&page=${n}`} />
    </div>
  );
}
