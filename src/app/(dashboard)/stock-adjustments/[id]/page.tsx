import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { formatPieces } from "@/lib/ledger";
import { canSeeEntry } from "@/lib/entries/access";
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
  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader back={{ href: "/stock-adjustments", label: "Back to Adjustments" }}
        title={doc.documentNo ? `Adjustment ${doc.documentNo}` : "Adjustment (not yet approved)"}
        description={`${formatDate(doc.entryDate)} · ${doc.reason}`}
        actions={<StatusBadge status={doc.status} />}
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
              <td className={tdNum}>{formatPieces(i.quantity.abs())}</td>
              {showCost && <td className={tdNum}>{i.unitCost ? i.unitCost.toFixed(4) : "on approval"}</td>}
              {showCost && <td className={tdNum}>{i.unitCost ? formatCurrency(i.unitCost.times(i.quantity), currency) : "—"}</td>}
            </tr>
          );
        })}
      </Table>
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
