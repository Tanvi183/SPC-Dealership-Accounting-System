import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { PARTNER_TX_LABEL } from "@/lib/modules/money-entries";
import { PageHeader } from "@/components/page-header";
import { Card, DetailRow, StatusBadge } from "@/components/entries/ui";
import { WorkflowPanel } from "@/components/entries/workflow-panel";
import { EntryChangeBox } from "@/components/entries/entry-change-box";

export default async function PartnerTxDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePagePermission("partners:view");
  const { id } = await params;
  const doc = await prisma.partnerTransaction.findUnique({
    where: { id },
    include: {
      partner: { select: { name: true } },
      createdBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      cancelledBy: { select: { name: true } },
    },
  });
  if (!doc) notFound();
  const currency = await getCurrency();
  const canManage = hasPermission(session.user.role, "partners:manage");
  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader back={{ href: "/partners", label: "Back to Partners" }}
        title={`${PARTNER_TX_LABEL[doc.type]} · ${doc.partner.name}`}
        description={`${formatDate(doc.entryDate)} · ${formatCurrency(doc.amount, currency)}`}
        actions={<StatusBadge status={doc.status} />}
      />
      <EntryChangeBox type="PARTNER_TRANSACTION" id={doc.id} status={doc.status} createdById={doc.createdById} />
      <WorkflowPanel
        type="PARTNER_TRANSACTION"
        id={doc.id}
        status={doc.status}
        canApprove={canManage}
        canCancel={canManage}
        editHref={canManage && doc.createdById === session.user.id ? `/partners/transactions/new?edit=${doc.id}` : undefined}
        rejectReason={doc.rejectReason}
        cancelReason={doc.cancelReason}
      />
      <Card>
        <dl>
          <DetailRow label="Partner">{doc.partner.name}</DetailRow>
          <DetailRow label="Type">{PARTNER_TX_LABEL[doc.type]}</DetailRow>
          <DetailRow label="Amount">{formatCurrency(doc.amount, currency)}</DetailRow>
          <DetailRow label="Method">{PAYMENT_METHOD_LABEL[doc.method]}</DetailRow>
          {doc.note && <DetailRow label="Note">{doc.note}</DetailRow>}
          <DetailRow label="Entered by">{doc.createdBy.name} · {formatDateTime(doc.createdAt)}</DetailRow>
          {doc.approvedBy && doc.approvedAt && <DetailRow label="Approved by">{doc.approvedBy.name} · {formatDateTime(doc.approvedAt)}</DetailRow>}
          {doc.cancelledBy && doc.cancelledAt && <DetailRow label="Cancelled by">{doc.cancelledBy.name} · {formatDateTime(doc.cancelledAt)}</DetailRow>}
        </dl>
      </Card>
    </div>
  );
}
