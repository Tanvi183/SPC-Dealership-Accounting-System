import Link from "next/link";
import { UNNAMED_BUYER } from "@/lib/walk-in";
import { RETAIL_SALES } from "@/lib/features";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { formatPieces } from "@/lib/ledger";
import { canSeeEntry } from "@/lib/entries/access";
import { PAYMENT_METHOD_LABEL, hasSqftSize, sqftOf } from "@/lib/entries/lines";
import { REFUND_LABEL } from "@/lib/modules/returns";
import { PageHeader } from "@/components/page-header";
import { Card, DetailRow, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { WorkflowPanel } from "@/components/entries/workflow-panel";
import { EntryChangeBox } from "@/components/entries/entry-change-box";

export default async function ReturnDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const { id } = await params;
  const ret = await prisma.saleReturn.findUnique({
    where: { id },
    include: {
      customer: { select: { name: true, isWalkIn: true } },
      sale: { select: { id: true, invoiceNo: true, buyerName: true } },
      items: {
        orderBy: { id: "asc" },
        include: {
          variant: { select: { sku: true, product: { select: { name: true } } } },
          saleItem: { select: { unitsPerBox: true, sqftPerBox: true } },
        },
      },
      createdBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      cancelledBy: { select: { name: true } },
    },
  });
  if (!ret || !canSeeEntry(viewer, ret)) notFound();
  const currency = await getCurrency();
  // Costs here are worked out on approval (average cost), so even the creator must not see them.
  const showCost = hasPermission(session.user.role, "catalog:view_cost");

  // Batches are optional: show the column only when a line has one.
  const hasBatch = ret.items.some((x) => Boolean(x.batch));
  // Retail returns name the buyer printed on the invoice, not the built-in walk-in account.
  const buyer = ret.customer.isWalkIn ? `${ret.sale.buyerName || UNNAMED_BUYER}${RETAIL_SALES ? " (retail)" : ""}` : ret.customer.name;
  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader back={{ href: "/returns", label: "Back to Returns" }}
        title={ret.documentNo ? `Return ${ret.documentNo}` : "Return (not yet approved)"}
        description={`${buyer} · ${formatDate(ret.entryDate)}`}
        actions={<StatusBadge status={ret.status} />}
      />
      <EntryChangeBox type="SALE_RETURN" id={ret.id} status={ret.status} createdById={ret.createdById} />
      <WorkflowPanel
        type="SALE_RETURN"
        id={ret.id}
        status={ret.status}
        canApprove={hasPermission(session.user.role, "entries:approve")}
        canCancel={hasPermission(session.user.role, "entries:edit_approved")}
        editHref={ret.createdById === session.user.id ? `/returns/new?edit=${ret.id}` : undefined}
        rejectReason={ret.rejectReason}
        cancelReason={ret.cancelReason}
      />
      <Table
        head={
          <tr>
            <th className={th}>Product</th>
            {hasBatch && <th className={th}>Batch</th>}
            <th className={th}>Condition</th>
            <th className={`${th} text-right`}>Quantity</th>
            <th className={`${th} text-right`}>Value</th>
            {showCost && <th className={`${th} text-right`}>Cost / pc</th>}
          </tr>
        }
      >
        {ret.items.map((i) => (
          <tr key={i.id}>
            <td className={td}>
              <span className="font-mono text-xs font-semibold">{i.variant.sku}</span>
              <span className="block text-xs text-slate-500">{i.variant.product.name}</span>
            </td>
            {hasBatch && <td className={td}>{i.batch || "—"}</td>}
            <td className={td}>
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${i.condition === "GOOD" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>
                {i.condition === "GOOD" ? "Good → sellable" : "Damaged → damaged stock"}
              </span>
            </td>
            <td className={tdNum}>
              {formatPieces(i.quantity)}
              {hasSqftSize(i.saleItem.unitsPerBox, i.saleItem.sqftPerBox) && (
                <span className="block text-xs font-semibold text-indigo-700">
                  {sqftOf(i.quantity, i.saleItem.unitsPerBox, i.saleItem.sqftPerBox).toNumber().toLocaleString("en-US", { maximumFractionDigits: 2 })} sq ft
                </span>
              )}
            </td>
            <td className={tdNum}>{formatCurrency(i.lineTotal, currency)}</td>
            {showCost && <td className={tdNum}>{i.unitCost ? formatCurrency(i.unitCost, currency) : "on approval"}</td>}
          </tr>
        ))}
      </Table>
      <div className="grid gap-5 md:grid-cols-2">
        <Card title="Return">
          <dl>
            <DetailRow label="Invoice">
              <Link href={`/sales/${ret.sale.id}`} className="text-indigo-700 hover:underline">
                {ret.sale.invoiceNo}
              </Link>
            </DetailRow>
            <DetailRow label="Customer">
              {ret.customer.isWalkIn ? (
                buyer
              ) : (
                <Link href={`/customers/${ret.customerId}`} className="text-indigo-700 hover:underline">
                  {ret.customer.name}
                </Link>
              )}
            </DetailRow>
            <DetailRow label="Reason">{ret.reason}</DetailRow>
            <DetailRow label="Refund">{REFUND_LABEL[ret.refundType]}</DetailRow>
            <DetailRow label="Return value">{formatCurrency(ret.total, currency)}</DetailRow>
            {ret.refundType === "CASH_REFUND" && (
              <DetailRow label={`Refunded (${PAYMENT_METHOD_LABEL[ret.paymentMethod]})`}>{formatCurrency(ret.refundAmount, currency)}</DetailRow>
            )}
          </dl>
        </Card>
        <Card title="History">
          <dl>
            <DetailRow label="Entered by">{ret.createdBy.name} · {formatDateTime(ret.createdAt)}</DetailRow>
            {ret.approvedBy && ret.approvedAt && <DetailRow label="Approved by">{ret.approvedBy.name} · {formatDateTime(ret.approvedAt)}</DetailRow>}
            {ret.cancelledBy && ret.cancelledAt && <DetailRow label="Cancelled by">{ret.cancelledBy.name} · {formatDateTime(ret.cancelledAt)}</DetailRow>}
            {ret.note && <DetailRow label="Note">{ret.note}</DetailRow>}
          </dl>
        </Card>
      </div>
    </div>
  );
}
