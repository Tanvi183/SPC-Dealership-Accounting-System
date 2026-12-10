import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { formatPieces } from "@/lib/ledger";
import { canSeeCostOf, canSeeEntry } from "@/lib/entries/access";
import { PAYMENT_METHOD_LABEL, perLabel, sqftNote } from "@/lib/entries/lines";
import { PageHeader } from "@/components/page-header";
import { Card, DetailRow, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { WorkflowPanel } from "@/components/entries/workflow-panel";
import { EntryChangeBox } from "@/components/entries/entry-change-box";

export default async function StockInDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const { id } = await params;

  const doc = await prisma.stockIn.findUnique({
    where: { id },
    include: {
      supplier: true,
      items: { orderBy: { id: "asc" }, include: { variant: { select: { sku: true, product: { select: { name: true } } } } } },
      expenses: { orderBy: { createdAt: "asc" }, include: { category: { select: { name: true } } } },
      createdBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      cancelledBy: { select: { name: true } },
    },
  });
  if (!doc) {
    // Deleted by the Admin: say so (old links, e.g. from the stock history, still point here).
    const deleted = await prisma.auditLog.findFirst({
      where: { entity: "StockIn", entityId: id, action: "ENTRY_DELETED" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, after: true, user: { select: { name: true } } },
    });
    if (!deleted) notFound();
    const no = (deleted.after as { documentNo?: string | null } | null)?.documentNo;
    return (
      <div>
        <PageHeader back={{ href: "/stock-in", label: "Back to Stock In" }} title={no ?? "Stock in"} description="This entry was deleted." />
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          Deleted by <strong className="text-slate-900">{deleted.user?.name ?? "the Admin"}</strong> on {formatDateTime(deleted.createdAt)}. It no longer counts anywhere; a copy is kept in the Audit Log.
        </div>
      </div>
    );
  }
  if (!canSeeEntry(viewer, doc)) notFound();
  const currency = await getCurrency();
  const showCost = canSeeCostOf(viewer, doc);
  const isAdmin = hasPermission(session.user.role, "entries:approve");
  // The latest Admin correction of this approved delivery, if any.
  const lastEdit = await prisma.auditLog.findFirst({
    where: { entity: "StockIn", entityId: doc.id, action: "ENTRY_EDITED_AFTER_APPROVAL" },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, after: true, user: { select: { name: true } } },
  });
  const editReason = (lastEdit?.after as { reason?: string } | null)?.reason;

  // Batches are optional: show the column only when a line has one.
  const hasBatch = doc.items.some((x) => Boolean(x.batch));
  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader back={{ href: "/stock-in", label: "Back to Stock In" }}
        title={doc.documentNo ? `Stock in ${doc.documentNo}` : "Stock in (not yet approved)"}
        description={`${doc.supplier.name} · ${formatDate(doc.entryDate)}`}
        actions={<StatusBadge status={doc.status} />}
      />

      {lastEdit && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-900">
          <strong>Edited after approval</strong> by {lastEdit.user?.name ?? "the Admin"} on {formatDateTime(lastEdit.createdAt)}
          {editReason ? <>: “{editReason}”</> : null}. The old values are kept in the Audit Log.
        </div>
      )}

      <EntryChangeBox type="STOCK_IN" id={doc.id} status={doc.status} createdById={doc.createdById} />

      <WorkflowPanel
        type="STOCK_IN"
        id={doc.id}
        status={doc.status}
        canApprove={isAdmin}
        canCancel={hasPermission(session.user.role, "entries:edit_approved")}
        editHref={doc.createdById === session.user.id ? `/stock-in/new?edit=${doc.id}` : undefined}
        approvedEditHref={hasPermission(session.user.role, "entries:edit_approved") ? `/stock-in/new?edit=${doc.id}` : undefined}
        rejectReason={doc.rejectReason}
        cancelReason={doc.cancelReason}
      />

      <Table
        head={
          <tr>
            <th className={th}>Product</th>
            {hasBatch && <th className={th}>Batch</th>}
            <th className={th}>Entered</th>
            <th className={`${th} text-right`}>Pieces</th>
            {showCost && <th className={`${th} text-right`}>Rate</th>}
            {showCost && <th className={`${th} text-right`}>Line total</th>}
            {showCost && hasPermission(session.user.role, "catalog:view_cost") && <th className={`${th} text-right`}>Landed / pc</th>}
          </tr>
        }
      >
        {doc.items.map((i) => (
          <tr key={i.id}>
            <td className={td}>
              <span className="font-mono text-xs font-semibold">{i.variant.sku}</span>
              <span className="block text-xs text-slate-500">{i.variant.product.name}</span>
            </td>
            {hasBatch && <td className={td}>{i.batch || "—"}</td>}
            <td className={td}>
              {i.entryQuantity.toString()} {i.entryUnit.toLowerCase()}
            </td>
            <td className={tdNum}>
              {formatPieces(i.quantity)}
              {sqftNote(i.quantity, i.priceBasis, i.unitsPerBox, i.sqftPerBox) && <span className="block text-xs font-medium text-indigo-700">{sqftNote(i.quantity, i.priceBasis, i.unitsPerBox, i.sqftPerBox)}</span>}
            </td>
            {showCost && (
              <td className={tdNum}>
                {formatCurrency(i.unitPrice, currency)}
                <span className="text-xs text-slate-400">{perLabel(i.priceBasis)}</span>
              </td>
            )}
            {showCost && <td className={tdNum}>{formatCurrency(i.lineTotal, currency)}</td>}
            {showCost && hasPermission(session.user.role, "catalog:view_cost") && (
              <td className={tdNum}>{i.landedUnitCost ? i.landedUnitCost.toFixed(4) : "on approval"}</td>
            )}
          </tr>
        ))}
      </Table>

      {showCost && doc.expenses.length > 0 && (
        <Card title="Delivery costs">
          <p className="mb-2 text-xs text-slate-500">Paid separately from the goods. Each is an expense and counts when this stock in is approved.</p>
          <ul className="divide-y divide-slate-100 text-sm">
            {doc.expenses.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link href={`/expenses/${e.id}`} className="font-medium text-indigo-700 hover:underline">
                  {e.category.name}
                  {e.payee ? <span className="font-normal text-slate-500"> · {e.payee}</span> : null}
                </Link>
                <span className="flex items-center gap-3">
                  <span className="text-xs text-slate-500">{PAYMENT_METHOD_LABEL[e.method]}</span>
                  <span className="font-semibold tabular-nums">{formatCurrency(e.amount, currency)}</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid gap-5 md:grid-cols-2">
        <Card title="Payment">
          <dl>
            <DetailRow label="Supplier">
              <Link href={`/suppliers/${doc.supplierId}`} className="text-indigo-700 hover:underline">
                {doc.supplier.name}
              </Link>
            </DetailRow>
            {doc.supplierRef && <DetailRow label="Supplier invoice">{doc.supplierRef}</DetailRow>}
            {showCost && (
              <>
                <DetailRow label="Goods total">{formatCurrency(doc.subtotal, currency)}</DetailRow>
                {doc.transportCost.gt(0) && <DetailRow label="Transport / unloading (in cost)">{formatCurrency(doc.transportCost, currency)}</DetailRow>}
                <DetailRow label={`Paid now (${PAYMENT_METHOD_LABEL[doc.paymentMethod]})`}>{formatCurrency(doc.paidAmount, currency)}</DetailRow>
                {doc.subtotal.gt(doc.paidAmount) && (
                  <>
                    <DetailRow label="Not paid now">{formatCurrency(doc.subtotal.minus(doc.paidAmount), currency)}</DetailRow>
                    {/* Not always a new debt: an advance with the company is used up first. */}
                    <p className="pb-1 text-right text-xs text-slate-500">
                      Taken from the advance first, if there is one; the rest is owed to the company.{" "}
                      <Link href="/company" className="text-indigo-700 hover:underline">
                        See statement
                      </Link>
                    </p>
                  </>
                )}
              </>
            )}
          </dl>
        </Card>
        <Card title="History">
          <dl>
            <DetailRow label="Entered by">{doc.createdBy.name} · {formatDateTime(doc.createdAt)}</DetailRow>
            {doc.approvedBy && doc.approvedAt && <DetailRow label="Approved by">{doc.approvedBy.name} · {formatDateTime(doc.approvedAt)}</DetailRow>}
            {doc.cancelledBy && doc.cancelledAt && <DetailRow label="Cancelled by">{doc.cancelledBy.name} · {formatDateTime(doc.cancelledAt)}</DetailRow>}
            {doc.note && <DetailRow label="Note">{doc.note}</DetailRow>}
          </dl>
        </Card>
      </div>
    </div>
  );
}
