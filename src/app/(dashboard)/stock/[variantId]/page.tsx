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

/** What each kind of document is called in reversal notes. */
const SOURCE_NOUN: Record<string, string> = {
  StockIn: "Delivery",
  Sale: "Invoice",
  SaleReturn: "Return",
  StockAdjustment: "Adjustment",
};

type SourceDoc = { no: string | null; status: string };

/** Document number and status of every entry the movements came from (missing = deleted). */
async function sourceDocs(movements: Array<{ sourceType: string; sourceId: string }>): Promise<Map<string, SourceDoc>> {
  const ids = (t: string) => [...new Set(movements.filter((m) => m.sourceType === t).map((m) => m.sourceId))];
  const [stockIns, sales, returns, adjustments] = await Promise.all([
    prisma.stockIn.findMany({ where: { id: { in: ids("StockIn") } }, select: { id: true, documentNo: true, status: true } }),
    prisma.sale.findMany({ where: { id: { in: ids("Sale") } }, select: { id: true, invoiceNo: true, status: true } }),
    prisma.saleReturn.findMany({ where: { id: { in: ids("SaleReturn") } }, select: { id: true, documentNo: true, status: true } }),
    prisma.stockAdjustment.findMany({ where: { id: { in: ids("StockAdjustment") } }, select: { id: true, documentNo: true, status: true } }),
  ]);
  const out = new Map<string, SourceDoc>();
  for (const d of stockIns) out.set(d.id, { no: d.documentNo, status: d.status });
  for (const d of sales) out.set(d.id, { no: d.invoiceNo, status: d.status });
  for (const d of returns) out.set(d.id, { no: d.documentNo, status: d.status });
  for (const d of adjustments) out.set(d.id, { no: d.documentNo, status: d.status });
  return out;
}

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
      select: { id: true, type: true, batch: true, quantity: true, unitCost: true, sourceType: true, sourceId: true, movementDate: true, createdAt: true },
    }),
    prisma.stockMovement.groupBy({ by: ["batch", "bucket"], where: { variantId }, _sum: { quantity: true } }),
    getCurrency(),
  ]);

  const docs = await sourceDocs(movements);
  // The last reversal of a cancelled entry is the cancellation; earlier ones (and any on a live
  // entry) undid an edit. A reversal whose entry no longer exists belongs to a deleted entry.
  const lastReversal = new Map<string, number>();
  for (const m of movements) if (m.type === "REVERSAL") lastReversal.set(m.sourceId, Math.max(lastReversal.get(m.sourceId) ?? 0, m.createdAt.getTime()));
  const reversalNote = (m: (typeof movements)[number]) => {
    const noun = SOURCE_NOUN[m.sourceType] ?? "Entry";
    const doc = docs.get(m.sourceId);
    if (!doc) return `${noun} deleted`;
    if (doc.status === "CANCELLED" && lastReversal.get(m.sourceId) === m.createdAt.getTime()) return `${noun} cancelled`;
    return `${noun} edited: old quantity undone`;
  };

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
  const held = batches.filter((b) => !dec(b._sum.quantity ?? 0).isZero());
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
      {/* Batches are optional: the breakdown only means something once a batch is used. */}
      {hasBatch && (
        <Card title="By batch">
          <div className="flex flex-wrap gap-2 text-sm">
            {held.length === 0 && <span className="text-slate-500">No stock.</span>}
            {held.map((b) => {
              const qty = dec(b._sum.quantity ?? 0);
              const sq = sqftOfPcs(qty);
              return (
                <span key={`${b.batch}|${b.bucket}`} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1">
                  <span className="font-medium text-slate-700">{b.batch ? `Batch ${b.batch}` : "No batch"}</span>
                  <span className={b.bucket === "SELLABLE" ? "text-emerald-700" : "text-red-700"}>{b.bucket === "SELLABLE" ? "sellable" : "damaged"}</span>
                  <span className="font-semibold">{formatPieces(qty)}</span>
                  {sq !== null && <SqftBadge sqft={sq} inline />}
                </span>
              );
            })}
          </div>
        </Card>
      )}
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
            <td className={td}>
              {TYPE_LABEL[m.type] ?? m.type}
              {m.type === "REVERSAL" && <span className="block text-xs text-slate-500">{reversalNote(m)}</span>}
            </td>
            {hasBatch && <td className={td}>{m.batch || "—"}</td>}
            <td className={`${tdNum} ${m.quantity.isNegative() ? "text-red-700" : "text-emerald-700"}`}>
              {m.quantity.isNegative() ? "−" : "+"}
              {formatPieces(m.quantity.abs())}
            </td>
            {canCost && <td className={tdNum}>{formatCurrency(m.unitCost, currency)}</td>}
            <td className={tdNum}>{formatPieces(m.balance)}</td>
            <td className={td}>
              {(() => {
                const doc = docs.get(m.sourceId);
                const label = doc?.no ?? (doc ? `${SOURCE_NOUN[m.sourceType] ?? "Entry"} (no number)` : null);
                if (!doc) return <span className="text-xs text-slate-400">Deleted {(SOURCE_NOUN[m.sourceType] ?? "entry").toLowerCase()}</span>;
                return SOURCE_HREF[m.sourceType] ? (
                  <Link href={`${SOURCE_HREF[m.sourceType]}/${m.sourceId}`} className="font-mono text-xs font-semibold text-indigo-700 hover:underline">
                    {label}
                  </Link>
                ) : (
                  label
                );
              })()}
            </td>
          </tr>
        ))}
      </Table>
      <Pager page={page} pageSize={PAGE} total={withBalance.length} hrefFor={(n) => `/stock/${variant.id}?bucket=${bucket}&page=${n}`} />
    </div>
  );
}
