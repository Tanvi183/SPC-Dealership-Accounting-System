import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, Banknote, Printer, Receipt, RotateCcw, TrendingUp, Wallet } from "lucide-react";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { boxNote, formatPieces } from "@/lib/ledger";
import { roundMoney, sum } from "@/lib/money";
import { canSeeEntry } from "@/lib/entries/access";
import { invoiceBalance } from "@/lib/balances";
import { PAYMENT_METHOD_LABEL, perLabel, sqftNote } from "@/lib/entries/lines";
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

  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);
  const totalPieces = sum(sale.items.map((i) => i.quantity));
  const due = balance ? balance.due : sale.total.minus(sale.paidAmount);
  const received = balance ? balance.paid.minus(balance.cashRefunded) : sale.paidAmount;
  const profit = sale.total.minus(cogs);

  return (
    <div className="max-w-6xl space-y-5">
      <PageHeader back={{ href: "/sales", label: "Back to Sales" }}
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
                {due.gt(0) && (
                  <LinkButton href={`/payments/new?type=CUSTOMER_IN&partyId=${sale.customerId}&saleId=${sale.id}`}>
                    <Banknote className="h-4 w-4" /> Receive payment
                  </LinkButton>
                )}
                <LinkButton href={`/returns/new?saleId=${sale.id}`} variant="secondary">
                  <RotateCcw className="h-4 w-4" /> Return
                </LinkButton>
              </>
            )}
          </>
        }
      />

      {sale.status === "PENDING" && priceChanged && hasPermission(session.user.role, "entries:approve") && (
        <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          Prices on this sale differ from the catalog price or include discounts (highlighted below). Check them before approving.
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

      {/* At a glance */}
      <div className={`grid gap-4 sm:grid-cols-2 ${canCost && sale.status === "APPROVED" ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        <Tile icon={Receipt} label="Invoice total" value={money(sale.total)} hint={sale.discount.isZero() ? `${formatPieces(totalPieces)} sold` : `after ${money(sale.discount)} discount`} />
        <Tile icon={Banknote} label="Received" value={money(received)} hint={sale.paidAmount.isZero() ? "Nothing paid at sale" : `${money(sale.paidAmount)} at sale (${PAYMENT_METHOD_LABEL[sale.paymentMethod]})`} tone="green" />
        <Tile
          icon={Wallet}
          label="Still due"
          value={due.gt(0) ? money(due) : "Paid"}
          hint={balance && !balance.returned.isZero() ? `after ${money(balance.returned)} returned` : due.gt(0) ? `Owed by ${sale.customer.name}` : "Nothing left to pay"}
          tone={due.gt(0) ? "amber" : "green"}
        />
        {canCost && sale.status === "APPROVED" && (
          <Tile icon={TrendingUp} label="Gross profit" value={money(profit)} hint={sale.total.isZero() ? undefined : `${profit.div(sale.total).times(100).toFixed(1)}% margin`} tone={profit.isNegative() ? "amber" : "green"} />
        )}
      </div>

      {/* Products */}
      <Card title="Products sold">
        <Table
          head={
            <tr>
              <th className={th}>Product</th>
              <th className={th}>Batch</th>
              <th className={`${th} text-right`}>Quantity</th>
              <th className={`${th} text-right`}>Rate</th>
              <th className={`${th} text-right`}>Discount</th>
              {canCost && <th className={`${th} text-right`}>Cost / pc</th>}
              <th className={`${th} text-right`}>Amount</th>
            </tr>
          }
        >
          {sale.items.map((i) => {
            const changed = !i.unitPrice.equals(i.listUnitPrice);
            const boxes = boxNote(i.quantity, { unitsPerBox: i.unitsPerBox });
            return (
              <tr key={i.id}>
                <td className={td}>
                  <span className="block font-medium text-slate-900">{i.variant.product.name}</span>
                  <span className="font-mono text-xs text-slate-500">{i.variant.sku}</span>
                </td>
                <td className={td}>{i.batch ? <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{i.batch}</span> : "—"}</td>
                <td className={tdNum}>
                  <span className="font-semibold">{formatPieces(i.quantity)}</span>
                  {sqftNote(i.quantity, i.priceBasis, i.unitsPerBox, i.sqftPerBox) && <span className="block text-xs font-medium text-indigo-700">{sqftNote(i.quantity, i.priceBasis, i.unitsPerBox, i.sqftPerBox)}</span>}
                  {boxes && <span className="block text-xs text-slate-500">{boxes}</span>}
                </td>
                <td className={tdNum}>
                  <span className={changed ? "font-semibold text-amber-700" : ""}>{money(i.unitPrice)}<span className="text-xs font-normal text-slate-400">{perLabel(i.priceBasis)}</span></span>
                  {changed && <span className="block text-xs text-slate-400 line-through">{money(i.listUnitPrice)}</span>}
                </td>
                <td className={tdNum}>{i.discount.isZero() ? <span className="text-slate-300">—</span> : <span className="text-amber-700">{money(i.discount)}</span>}</td>
                {canCost && <td className={`${tdNum} text-slate-600`}>{i.costAtSale ? money(i.costAtSale) : <span className="text-xs text-slate-400">on approval</span>}</td>}
                <td className={`${tdNum} font-semibold`}>{money(i.lineTotal)}</td>
              </tr>
            );
          })}
          <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
            <td className={td} colSpan={2}>
              Total
            </td>
            <td className={tdNum}>{formatPieces(totalPieces)}</td>
            <td className={tdNum}></td>
            <td className={tdNum}>{sale.discount.isZero() ? "" : money(sale.discount)}</td>
            {canCost && <td className={tdNum}></td>}
            <td className={tdNum}>{money(sale.total)}</td>
          </tr>
        </Table>
      </Card>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Customer">
          <Link href={`/customers/${sale.customerId}`} className="text-base font-semibold text-indigo-700 hover:underline">
            {sale.customer.name}
          </Link>
          <dl className="mt-2">
            {sale.customer.phone && <DetailRow label="Phone">{sale.customer.phone}</DetailRow>}
            {sale.customer.address && <DetailRow label="Address">{sale.customer.address}</DetailRow>}
          </dl>
          <div className="mt-3 border-t border-slate-100 pt-3">
            <dl>
              <DetailRow label="Subtotal">{money(sale.subtotal)}</DetailRow>
              {!sale.discount.isZero() && <DetailRow label="Discount">− {money(sale.discount)}</DetailRow>}
              <DetailRow label="Total">
                <span className="font-semibold">{money(sale.total)}</span>
              </DetailRow>
            </dl>
          </div>
        </Card>

        <Card title="Payments & returns">
          {sale.payments.length === 0 && sale.returns.length === 0 && sale.paidAmount.isZero() ? (
            <p className="text-sm text-slate-500">No payments or returns yet.</p>
          ) : (
            <ul className="space-y-2.5 text-sm">
              {!sale.paidAmount.isZero() && (
                <li className="flex items-center justify-between gap-3">
                  <span className="text-slate-600">
                    Paid at sale <span className="text-xs text-slate-400">({PAYMENT_METHOD_LABEL[sale.paymentMethod]})</span>
                  </span>
                  <span className="font-medium text-emerald-700">{money(sale.paidAmount)}</span>
                </li>
              )}
              {sale.payments.map((pmt) => (
                <li key={pmt.id} className="flex items-center justify-between gap-3">
                  <Link href={`/payments/${pmt.id}`} className="text-slate-600 hover:text-indigo-700 hover:underline">
                    Payment {formatDate(pmt.entryDate)} <span className="text-xs text-slate-400">({PAYMENT_METHOD_LABEL[pmt.method]}{pmt.status !== "APPROVED" ? `, ${pmt.status.toLowerCase()}` : ""})</span>
                  </Link>
                  <span className={pmt.status === "APPROVED" ? "font-medium text-emerald-700" : "text-slate-400"}>{money(pmt.amount)}</span>
                </li>
              ))}
              {sale.returns.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3">
                  <Link href={`/returns/${r.id}`} className="text-slate-600 hover:text-indigo-700 hover:underline">
                    Return {r.documentNo ?? ""} <span className="text-xs text-slate-400">({formatDate(r.entryDate)}{r.status !== "APPROVED" ? `, ${r.status.toLowerCase()}` : ""})</span>
                  </Link>
                  <span className={r.status === "APPROVED" ? "font-medium text-amber-700" : "text-slate-400"}>− {money(r.total)}</span>
                </li>
              ))}
              <li className="flex items-center justify-between gap-3 border-t border-slate-100 pt-2.5 font-semibold">
                <span>Still due</span>
                <span className={due.gt(0) ? "text-amber-700" : "text-emerald-700"}>{due.gt(0) ? money(due) : "Paid"}</span>
              </li>
            </ul>
          )}
        </Card>

        <Card title="History">
          <dl>
            <DetailRow label="Entered by">{sale.createdBy.name} · {formatDateTime(sale.createdAt)}</DetailRow>
            {sale.approvedBy && sale.approvedAt && <DetailRow label="Approved by">{sale.approvedBy.name} · {formatDateTime(sale.approvedAt)}</DetailRow>}
            {sale.cancelledBy && sale.cancelledAt && <DetailRow label="Cancelled by">{sale.cancelledBy.name} · {formatDateTime(sale.cancelledAt)}</DetailRow>}
          </dl>
          {sale.note && (
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <span className="block text-xs font-semibold uppercase tracking-wide text-amber-700">Note</span>
              {sale.note}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function Tile({
  icon: Icon,
  label,
  value,
  hint,
  tone,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  hint?: string;
  tone?: "green" | "amber";
}) {
  const color = tone === "green" ? "text-emerald-700" : tone === "amber" ? "text-amber-700" : "text-slate-900";
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
      <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-slate-500">
        <Icon className="h-3.5 w-3.5" /> {label}
      </p>
      <p className={`mt-1 truncate text-xl font-semibold tabular-nums ${color}`}>{value}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
