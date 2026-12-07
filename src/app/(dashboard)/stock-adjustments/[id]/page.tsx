import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { formatPieces } from "@/lib/ledger";
import { canSeeEntry } from "@/lib/entries/access";
import { hasSqftSize, sqftOf } from "@/lib/entries/lines";
import { describeAdjustment } from "@/lib/adjustment-scenarios";
import { ZERO } from "@/lib/money";
import { PageHeader } from "@/components/page-header";
import { Card, DetailRow, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { WorkflowPanel } from "@/components/entries/workflow-panel";
import { EntryChangeBox } from "@/components/entries/entry-change-box";

export default async function AdjustmentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const { id } = await params;
  const doc = await prisma.stockAdjustment.findUnique({
    where: { id },
    include: {
      items: {
        orderBy: { id: "asc" },
        include: { variant: { select: { sku: true, sqftPerBox: true, product: { select: { name: true } } } } },
      },
      createdBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      cancelledBy: { select: { name: true } },
    },
  });
  if (!doc || !canSeeEntry(viewer, doc)) notFound();
  const currency = await getCurrency();
  // Costs here are worked out on approval (average cost), so even the creator must not see them.
  const showCost = hasPermission(session.user.role, "catalog:view_cost");

  // Batches are optional: show the column only when a line has one.
  const hasBatch = doc.items.some((x) => Boolean(x.batch));
  const areaOf = (i: (typeof doc.items)[number]) =>
    hasSqftSize(i.unitsPerBox, i.variant.sqftPerBox) ? sqftOf(i.quantity.abs(), i.unitsPerBox, i.variant.sqftPerBox) : null;
  const num = (x: { toNumber(): number }) => x.toNumber().toLocaleString("en-US", { maximumFractionDigits: 2 });
  // Net change across the lines: pieces, sq ft (items that have a size) and value (once costed).
  const net = doc.items.reduce(
    (a, i) => {
      const area = areaOf(i);
      return {
        pcs: a.pcs.plus(i.quantity),
        sqft: area ? a.sqft.plus(i.quantity.isNegative() ? area.negated() : area) : a.sqft,
        hasSqft: a.hasSqft || area !== null,
        value: i.unitCost ? a.value.plus(i.unitCost.times(i.quantity)) : a.value,
      };
    },
    { pcs: ZERO, sqft: ZERO, hasSqft: false, value: ZERO }
  );
  const costed = doc.items.every((i) => i.unitCost !== null);
  const signedMoney = (x: typeof ZERO) => `${x.isNegative() ? "−" : ""}${formatCurrency(x.abs(), currency)}`;
  const signed = (x: typeof ZERO, unit: string) => `${x.isNegative() ? "−" : x.isZero() ? "" : "+"}${num(x.abs())} ${unit}`;
  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader back={{ href: "/stock-adjustments", label: "Back to Adjustments" }}
        title={`${doc.isOpening ? "Opening stock" : "Adjustment"} ${doc.documentNo ?? "(not yet approved)"}`}
        description={[formatDate(doc.entryDate), describeAdjustment(doc.items, doc.isOpening), doc.reason].filter((x, i, a) => x && a.indexOf(x) === i).join(" · ")}
        actions={
          <span className="flex items-center gap-2">
            {doc.isOpening && (
              <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">Opening stock · not in profit</span>
            )}
            <StatusBadge status={doc.status} />
          </span>
        }
      />
      <EntryChangeBox type="STOCK_ADJUSTMENT" id={doc.id} status={doc.status} createdById={doc.createdById} />
      <WorkflowPanel
        type="STOCK_ADJUSTMENT"
        id={doc.id}
        status={doc.status}
        canApprove={hasPermission(session.user.role, "entries:approve")}
        canCancel={hasPermission(session.user.role, "entries:edit_approved")}
        editHref={doc.createdById === session.user.id ? `/stock-adjustments/new?edit=${doc.id}` : undefined}
        rejectReason={doc.rejectReason}
        cancelReason={doc.cancelReason}
      />
      <Table
        head={
          <tr>
            <th className={th}>Product</th>
            {hasBatch && <th className={th}>Batch</th>}
            <th className={th}>Stock</th>
            <th className={th}>Change</th>
            <th className={`${th} text-right`}>Quantity</th>
            {showCost && <th className={`${th} text-right`}>Cost / pc</th>}
            {showCost && <th className={`${th} text-right`}>Value</th>}
          </tr>
        }
      >
        {doc.items.map((i) => {
          const add = i.quantity.isPositive();
          return (
            <tr key={i.id}>
              <td className={td}>
                <span className="font-mono text-xs font-semibold">{i.variant.sku}</span>
                <span className="block text-xs text-slate-500">{i.variant.product.name}</span>
              </td>
              {hasBatch && <td className={td}>{i.batch || "—"}</td>}
              <td className={td}>{i.bucket === "SELLABLE" ? "Sellable" : "Damaged"}</td>
              <td className={`${td} font-semibold ${add ? "text-emerald-700" : "text-red-700"}`}>{add ? "Add" : "Remove"}</td>
              <td className={tdNum}>
                {formatPieces(i.quantity.abs())}
                {areaOf(i) && <span className="block text-xs font-semibold text-indigo-700">{num(areaOf(i)!)} sq ft</span>}
              </td>
              {showCost && <td className={tdNum}>{i.unitCost ? formatCurrency(i.unitCost, currency) : "on approval"}</td>}
              {showCost && <td className={tdNum}>{i.unitCost ? signedMoney(i.unitCost.times(i.quantity)) : "—"}</td>}
            </tr>
          );
        })}
        {doc.items.length > 1 || net.hasSqft ? (
          <tr className="bg-slate-50 font-semibold">
            <td className={td} colSpan={hasBatch ? 4 : 3}>
              Net change
            </td>
            <td className={tdNum}>
              {signed(net.pcs, "pcs")}
              {net.hasSqft && <span className="block text-xs text-indigo-700">{signed(net.sqft, "sq ft")}</span>}
            </td>
            {showCost && <td className={td} />}
            {showCost && <td className={tdNum}>{costed ? signedMoney(net.value) : "on approval"}</td>}
          </tr>
        ) : null}
      </Table>
      {showCost && costed && !net.value.isZero() && (
        <p className="text-sm text-slate-600">
          {doc.isOpening
            ? `Adds ${formatCurrency(net.value, currency)} to stock value. Not counted as profit.`
            : net.value.isNegative()
              ? `Counts as a loss of ${formatCurrency(net.value.abs(), currency)} in profit and loss.`
              : `Counts as a gain of ${formatCurrency(net.value, currency)} in profit and loss.`}
        </p>
      )}
      <Card title="History">
        <dl>
          <DetailRow label="Entered by">{doc.createdBy.name} · {formatDateTime(doc.createdAt)}</DetailRow>
          {doc.approvedBy && doc.approvedAt && <DetailRow label="Approved by">{doc.approvedBy.name} · {formatDateTime(doc.approvedAt)}</DetailRow>}
          {doc.cancelledBy && doc.cancelledAt && <DetailRow label="Cancelled by">{doc.cancelledBy.name} · {formatDateTime(doc.cancelledAt)}</DetailRow>}
          {doc.note && <DetailRow label="Note">{doc.note}</DetailRow>}
        </dl>
      </Card>
    </div>
  );
}
