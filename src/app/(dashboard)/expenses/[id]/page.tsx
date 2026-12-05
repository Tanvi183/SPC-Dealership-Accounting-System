import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { canSeeEntry } from "@/lib/entries/access";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { PageHeader } from "@/components/page-header";
import { Card, DetailRow, StatusBadge } from "@/components/entries/ui";
import { WorkflowPanel } from "@/components/entries/workflow-panel";
import { EntryChangeBox } from "@/components/entries/entry-change-box";

export default async function ExpenseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePagePermission("catalog:view");
  const { id } = await params;
  const doc = await prisma.expense.findUnique({
    where: { id },
    include: {
      category: { select: { name: true } },
      createdBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      cancelledBy: { select: { name: true } },
    },
  });
  if (!doc || !canSeeEntry({ id: session.user.id, role: session.user.role }, doc)) notFound();
  const currency = await getCurrency();
  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader back={{ href: "/expenses", label: "Back to Expenses" }}
        title={`Expense · ${doc.category.name}`}
        description={`${formatDate(doc.entryDate)} · ${formatCurrency(doc.amount, currency)}`}
        actions={<StatusBadge status={doc.status} />}
      />
      <EntryChangeBox type="EXPENSE" id={doc.id} status={doc.status} createdById={doc.createdById} />
      <WorkflowPanel
        type="EXPENSE"
        id={doc.id}
        status={doc.status}
        canApprove={hasPermission(session.user.role, "entries:approve")}
        canCancel={hasPermission(session.user.role, "entries:edit_approved")}
        editHref={doc.createdById === session.user.id ? `/expenses/new?edit=${doc.id}` : undefined}
        rejectReason={doc.rejectReason}
        cancelReason={doc.cancelReason}
      />
      <Card>
        <dl>
          <DetailRow label="Category">{doc.category.name}</DetailRow>
          <DetailRow label="Amount">{formatCurrency(doc.amount, currency)}</DetailRow>
          <DetailRow label="Paid from">{PAYMENT_METHOD_LABEL[doc.method]}</DetailRow>
          {doc.payee && <DetailRow label="Paid to">{doc.payee}</DetailRow>}
          {doc.paidBy && <DetailRow label="Paid by">{doc.paidBy}</DetailRow>}
          {doc.receiptUrl && (
            <DetailRow label="Receipt">
              <a href={doc.receiptUrl} target="_blank" rel="noopener noreferrer" className="text-indigo-700 hover:underline">
                Open receipt
              </a>
            </DetailRow>
          )}
          {doc.note && <DetailRow label="Note">{doc.note}</DetailRow>}
          <DetailRow label="Entered by">{doc.createdBy.name} · {formatDateTime(doc.createdAt)}</DetailRow>
          {doc.approvedBy && doc.approvedAt && <DetailRow label="Approved by">{doc.approvedBy.name} · {formatDateTime(doc.approvedAt)}</DetailRow>}
          {doc.cancelledBy && doc.cancelledAt && <DetailRow label="Cancelled by">{doc.cancelledBy.name} · {formatDateTime(doc.cancelledAt)}</DetailRow>}
        </dl>
      </Card>
    </div>
  );
}
