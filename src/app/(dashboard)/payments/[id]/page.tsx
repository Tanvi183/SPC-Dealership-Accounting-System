import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { canSeePayment } from "@/lib/entries/access";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { PageHeader } from "@/components/page-header";
import { Card, DetailRow, StatusBadge } from "@/components/entries/ui";
import { WorkflowPanel } from "@/components/entries/workflow-panel";
import { EntryChangeBox } from "@/components/entries/entry-change-box";

export default async function PaymentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePagePermission("catalog:view");
  const { id } = await params;
  const doc = await prisma.payment.findUnique({
    where: { id },
    include: {
      customer: { select: { id: true, name: true } },
      supplier: { select: { id: true, name: true } },
      sale: { select: { id: true, invoiceNo: true } },
      createdBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      cancelledBy: { select: { name: true } },
    },
  });
  if (!doc || !canSeePayment({ id: session.user.id, role: session.user.role }, doc)) notFound();
  const currency = await getCurrency();
  const party = doc.customer ?? doc.supplier;
  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader back={{ href: "/payments", label: "Back to Payments" }}
        title={doc.type === "CUSTOMER_IN" ? "Payment received" : "Payment to supplier"}
        description={`${party?.name ?? ""} · ${formatDate(doc.entryDate)} · ${formatCurrency(doc.amount, currency)}${doc.discount.gt(0) ? ` + ${formatCurrency(doc.discount, currency)} discount` : ""}`}
        actions={<StatusBadge status={doc.status} />}
      />
      <EntryChangeBox type="PAYMENT" id={doc.id} status={doc.status} createdById={doc.createdById} />
      <WorkflowPanel
        type="PAYMENT"
        id={doc.id}
        status={doc.status}
        canApprove={hasPermission(session.user.role, "entries:approve")}
        canCancel={hasPermission(session.user.role, "entries:edit_approved")}
        editHref={doc.createdById === session.user.id ? `/payments/new?edit=${doc.id}` : undefined}
        rejectReason={doc.rejectReason}
        cancelReason={doc.cancelReason}
      />
      <Card>
        <dl>
          <DetailRow label={doc.type === "CUSTOMER_IN" ? "Customer" : "Supplier"}>
            {party && (
              <Link href={`/${doc.customer ? "customers" : "suppliers"}/${party.id}`} className="text-indigo-700 hover:underline">
                {party.name}
              </Link>
            )}
          </DetailRow>
          {doc.sale && (
            <DetailRow label="Invoice">
              <Link href={`/sales/${doc.sale.id}`} className="text-indigo-700 hover:underline">
                {doc.sale.invoiceNo}
              </Link>
            </DetailRow>
          )}
          <DetailRow label="Amount received">{formatCurrency(doc.amount, currency)}</DetailRow>
          {doc.discount.gt(0) && (
            <>
              <DetailRow label="Discount given">{formatCurrency(doc.discount, currency)}</DetailRow>
              <DetailRow label="Discount reason">{doc.discountReason ?? "-"}</DetailRow>
              <DetailRow label="Cleared from due">{formatCurrency(doc.amount.plus(doc.discount), currency)}</DetailRow>
            </>
          )}
          <DetailRow label="Method">{PAYMENT_METHOD_LABEL[doc.method]}</DetailRow>
          {doc.reference && <DetailRow label="Reference">{doc.reference}</DetailRow>}
          {doc.note && <DetailRow label="Note">{doc.note}</DetailRow>}
          <DetailRow label="Entered by">{doc.createdBy.name} · {formatDateTime(doc.createdAt)}</DetailRow>
          {doc.approvedBy && doc.approvedAt && <DetailRow label="Approved by">{doc.approvedBy.name} · {formatDateTime(doc.approvedAt)}</DetailRow>}
          {doc.cancelledBy && doc.cancelledAt && <DetailRow label="Cancelled by">{doc.cancelledBy.name} · {formatDateTime(doc.cancelledAt)}</DetailRow>}
        </dl>
      </Card>
    </div>
  );
}
