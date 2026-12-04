import Link from "next/link";
import { notFound } from "next/navigation";
import { Printer, RotateCcw, Banknote } from "lucide-react";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { formatPieces } from "@/lib/ledger";
import { roundMoney } from "@/lib/money";
import { canSeeEntry } from "@/lib/entries/access";
import { invoiceBalance } from "@/lib/balances";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { PageHeader } from "@/components/page-header";
import { Card, DetailRow, LinkButton, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { WorkflowPanel } from "@/components/entries/workflow-panel";
import { EntryChangeBox } from "@/components/entries/entry-change-box";

export default async function SaleDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const { id } = await params;
  const sale = await prisma.sale.findUnique({
    where: { id },
    include: {
      customer: true,
      items: { orderBy: { id: "asc" }, include: { variant: { select: { sku: true, product: { select: { name: true } } } } } },
      returns: { orderBy: { entryDate: "asc" }, select: { id: true, documentNo: true, status: true, total: true, entryDate: true } },
      payments: { orderBy: { entryDate: "asc" }, select: { id: true, status: true, amount: true, entryDate: true, method: true } },
      createdBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      cancelledBy: { select: { name: true } },
    },
  });
  if (!sale || !canSeeEntry(viewer, sale)) notFound();
  const currency = await getCurrency();
  const canCost = hasPermission(session.user.role, "catalog:view_cost");
  const cogs = sale.items.reduce((a, i) => a.plus(i.quantity.times(i.costAtSale ?? 0)), roundMoney(0));
  const balance = sale.status === "APPROVED" ? await invoiceBalance(prisma, sale.id) : null;
  const priceChanged = sale.items.some((i) => !i.unitPrice.equals(i.listUnitPrice) || !i.discount.isZero());

  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader
        title={sale.invoiceNo ? `Invoice ${sale.invoiceNo}` : "Sale (not yet approved)"}
        description={`${sale.customer.name} · ${formatDate(sale.entryDate)}`}
        actions={
          <>
            <StatusBadge status={sale.status} />
            {sale.invoiceNo && (
              <LinkButton href={`/sales/${sale.id}/invoice`} variant="secondary">
                <Printer className="h-4 w-4" /> Print / PDF
              </LinkButton>
            )}
            {sale.status === "APPROVED" && hasPermission(session.user.role, "entries:create") && (
              <>
                <LinkButton href={`/returns/new?saleId=${sale.id}`} variant="secondary">
                  <RotateCcw className="h-4 w-4" /> Return
                </LinkButton>
                {balance && balance.due.gt(0) && (
                  <LinkButton href={`/payments/new?type=CUSTOMER_IN&partyId=${sale.customerId}&saleId=${sale.id}`} variant="secondary">
                    <Banknote className="h-4 w-4" /> Receive payment ({formatCurrency(balance.due, currency)} due)
                  </LinkButton>
                )}
              </>
            )}
          </>
        }
      />

      {sale.status === "PENDING" && priceChanged && hasPermission(session.user.role, "entries:approve") && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Prices on this sale differ from the catalog price or include discounts. Check the lines before approving.
        </p>
      )}

      <EntryChangeBox type="SALE" id={sale.id} status={sale.status} createdById={sale.createdById} />

      <WorkflowPanel
        type="SALE"
        id={sale.id}
        status={sale.status}
        canApprove={hasPermission(session.user.role, "entries:approve")}
        canCancel={hasPermission(session.user.role, "entries:edit_approved")}
        editHref={sale.createdById === session.user.id ? `/sales/new?edit=${sale.id}` : undefined}
        rejectReason={sale.rejectReason}
        cancelReason={sale.cancelReason}
      />

      <Table
        head={
          <tr>
            <th className={th}>Product</th>
            <th className={th}>Batch</th>
            <th className={`${th} text-right`}>Quantity</th>
            <th className={`${th} text-right`}>List / pc</th>
            <th className={`${th} text-right`}>Price / pc</th>
            <th className={`${th} text-right`}>Discount</th>
            <th className={`${th} text-right`}>Amount</th>
            {canCost && <th className={`${th} text-right`}>Cost / pc</th>}
          </tr>
        }
      >
        {sale.items.map((i) => (
          <tr key={i.id}>
            <td className={td}>
              <span className="font-mono text-xs font-semibold">{i.variant.sku}</span>
              <span className="block text-xs text-slate-500">{i.variant.product.name}</span>
            </td>
            <td className={td}>{i.batch || "—"}</td>
            <td className={tdNum}>
              {formatPieces(i.quantity)}
              <span className="block text-xs text-slate-500">
                entered {i.entryQuantity.toString()} {i.entryUnit.toLowerCase()}
              </span>
            </td>
            <td className={tdNum}>{formatCurrency(i.listUnitPrice, currency)}</td>
            <td className={`${tdNum} ${i.unitPrice.equals(i.listUnitPrice) ? "" : "font-semibold text-amber-700"}`}>
              {formatCurrency(i.unitPrice, currency)}
            </td>
            <td className={tdNum}>{i.discount.isZero() ? "—" : formatCurrency(i.discount, currency)}</td>
            <td className={tdNum}>{formatCurrency(i.lineTotal, currency)}</td>
            {canCost && <td className={tdNum}>{i.costAtSale ? i.costAtSale.toFixed(4) : "on approval"}</td>}
          </tr>
        ))}
      </Table>

      <div className="grid gap-5 md:grid-cols-2">
        <Card title="Totals">
          <dl>
            <DetailRow label="Customer">
              <Link href={`/customers/${sale.customerId}`} className="text-indigo-700 hover:underline">
                {sale.customer.name}
              </Link>
            </DetailRow>
            <DetailRow label="Subtotal">{formatCurrency(sale.subtotal, currency)}</DetailRow>
            <DetailRow label="Discount">{formatCurrency(sale.discount, currency)}</DetailRow>
            <DetailRow label="Total">{formatCurrency(sale.total, currency)}</DetailRow>
            <DetailRow label={`Received at sale (${PAYMENT_METHOD_LABEL[sale.paymentMethod]})`}>{formatCurrency(sale.paidAmount, currency)}</DetailRow>
            <DetailRow label="Due on this invoice">{formatCurrency(sale.total.minus(sale.paidAmount), currency)}</DetailRow>
            {canCost && sale.status === "APPROVED" && (
              <DetailRow label="Gross profit">{formatCurrency(sale.total.minus(cogs), currency)}</DetailRow>
            )}
          </dl>
        </Card>
        <Card title="History">
          <dl>
            <DetailRow label="Entered by">{sale.createdBy.name} · {formatDateTime(sale.createdAt)}</DetailRow>
            {sale.approvedBy && sale.approvedAt && <DetailRow label="Approved by">{sale.approvedBy.name} · {formatDateTime(sale.approvedAt)}</DetailRow>}
            {sale.cancelledBy && sale.cancelledAt && <DetailRow label="Cancelled by">{sale.cancelledBy.name} · {formatDateTime(sale.cancelledAt)}</DetailRow>}
            {sale.note && <DetailRow label="Note">{sale.note}</DetailRow>}
            {sale.returns.map((r) => (
              <DetailRow key={r.id} label={`Return ${r.documentNo ?? ""} (${r.status.toLowerCase()})`}>
                <Link href={`/returns/${r.id}`} className="text-indigo-700 hover:underline">
                  {formatCurrency(r.total, currency)}
                </Link>
              </DetailRow>
            ))}
            {sale.payments.map((pmt) => (
              <DetailRow key={pmt.id} label={`Payment ${formatDate(pmt.entryDate)} (${pmt.status.toLowerCase()})`}>
                <Link href={`/payments/${pmt.id}`} className="text-indigo-700 hover:underline">
                  {formatCurrency(pmt.amount, currency)}
                </Link>
              </DetailRow>
            ))}
          </dl>
        </Card>
      </div>
    </div>
  );
}
