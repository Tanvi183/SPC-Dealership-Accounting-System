import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CircleDot,
  FileDown,
  MapPin,
  Phone,
  Printer,
  RotateCcw,
  ShoppingBag,
  StickyNote,
  Store,
  TrendingUp,
  XCircle,
} from "lucide-react";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { boxNote, formatPieces } from "@/lib/ledger";
import { ZERO, roundMoney, sum } from "@/lib/money";
import { canSeeEntry } from "@/lib/entries/access";
import { netOfApprovedReturns } from "@/lib/sale-returns";
import { invoiceBalance } from "@/lib/balances";
import { customerBalances } from "@/lib/finance";
import { PAYMENT_METHOD_LABEL, hasSqftSize, perLabel, sqftOf } from "@/lib/entries/lines";
import { buyerLabel } from "@/lib/walk-in";
import { RETAIL_SALES } from "@/lib/features";
import { PageHeader } from "@/components/page-header";
import { LinkButton, StatusBadge } from "@/components/entries/ui";
import { WorkflowPanel } from "@/components/entries/workflow-panel";
import { EntryChangeBox } from "@/components/entries/entry-change-box";
import { EditedNote } from "@/components/entries/edited-note";

const card = "overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs";
const cardHead = "border-b border-slate-100 px-5 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500";
const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

export default async function SaleDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const { id } = await params;
  const sale = await prisma.sale.findUnique({
    where: { id },
    include: {
      customer: true,
      items: { orderBy: { id: "asc" }, include: { variant: { select: { sku: true, product: { select: { name: true } } } } } },
      returns: { orderBy: { entryDate: "asc" }, select: { id: true, documentNo: true, status: true, total: true, entryDate: true, refundType: true } },
      payments: { orderBy: { entryDate: "asc" }, select: { id: true, status: true, amount: true, discount: true, discountReason: true, entryDate: true, method: true } },
      createdBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      cancelledBy: { select: { name: true } },
    },
  });
  if (!sale || !canSeeEntry(viewer, sale)) notFound();

  const retail = sale.customer.isWalkIn;
  // Retail selling is off (lib/features): an old walk-in sale is shown like any other customer.
  const retailBadge = retail && RETAIL_SALES;
  // Lines as kept after returns: returned goods are not listed again (the history shows them).
  const [currency, balance, account, kept] = await Promise.all([
    getCurrency(),
    sale.status === "APPROVED" ? invoiceBalance(prisma, sale.id) : Promise.resolve(null),
    retail ? Promise.resolve(null) : customerBalances([sale.customerId]).then((m) => m.get(sale.customerId) ?? null),
    netOfApprovedReturns(prisma, sale),
  ]);
  const role = session.user.role;
  const canCost = hasPermission(role, "catalog:view_cost");
  const canEnter = hasPermission(role, "entries:create");
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);

  const cogs = sale.items.reduce((a, i) => a.plus(i.quantity.times(i.costAtSale ?? 0)), roundMoney(0));
  const profit = sale.total.minus(cogs);
  const priceChanged = sale.items.some((i) => !i.unitPrice.equals(i.listUnitPrice) || !i.discount.isZero());
  const totalPieces = sum(kept.items.map((i) => i.quantity));
  const totalSqft = sum(kept.items.filter((i) => hasSqftSize(i.unitsPerBox, i.sqftPerBox)).map((i) => sqftOf(i.quantity, i.unitsPerBox, i.sqftPerBox)));
  const due = balance ? balance.due : sale.total.minus(sale.paidAmount);
  // Includes account payments applied here (oldest invoice first).
  const received = balance ? balance.paid.minus(balance.cashRefunded).plus(balance.allocated) : sale.paidAmount;
  const returned = balance?.returned ?? ZERO;
  const net = sale.total.minus(returned);
  const pct = net.gt(0) ? Math.min(100, Math.max(0, received.div(net).times(100).toNumber())) : 100;
  const live = sale.status === "APPROVED" || sale.status === "PENDING";
  const name = buyerLabel(sale);
  const phone = retail ? sale.buyerPhone : sale.customer.phone;
  const address = retail ? sale.buyerAddress : sale.customer.address;

  // Money in and out on this invoice, oldest first.
  const moneyEvents = [
    ...(!sale.paidAmount.isZero()
      ? [{ key: "at-sale", date: sale.entryDate, label: "Paid at sale", sub: PAYMENT_METHOD_LABEL[sale.paymentMethod], amount: sale.paidAmount, sign: "+", done: true, href: undefined as string | undefined }]
      : []),
    ...sale.payments
      .filter((p) => p.amount.gt(0))
      .map((p) => ({
        key: p.id,
        date: p.entryDate,
        label: "Payment",
        sub: `${PAYMENT_METHOD_LABEL[p.method]}${p.status !== "APPROVED" ? ` · ${p.status.toLowerCase()}` : ""}`,
        amount: p.amount,
        sign: "+",
        done: p.status === "APPROVED",
        href: `/payments/${p.id}`,
      })),
    // Discounts forgiven when the customer paid: they clear the due but are not money received.
    ...sale.payments
      .filter((p) => p.discount.gt(0))
      .map((p) => ({
        key: `${p.id}-discount`,
        date: p.entryDate,
        label: "Discount given",
        sub: `${p.discountReason ?? "On payment"}${p.status !== "APPROVED" ? ` · ${p.status.toLowerCase()}` : ""}`,
        amount: p.discount,
        sign: "−",
        done: p.status === "APPROVED",
        href: `/payments/${p.id}`,
      })),
    ...sale.returns.map((r) => ({
      key: r.id,
      date: r.entryDate,
      label: `Return ${r.documentNo ?? ""}`.trim(),
      sub: `${r.refundType === "CASH_REFUND" ? "Cash refund" : r.refundType === "CREDIT_NOTE" ? "Credit note" : "Reduces due"}${r.status !== "APPROVED" ? ` · ${r.status.toLowerCase()}` : ""}`,
      amount: r.total,
      sign: "−",
      done: r.status === "APPROVED",
      href: `/returns/${r.id}`,
    })),
    // The customer's general payments, applied to the oldest unpaid invoices first.
    ...(balance && balance.allocated.gt(0)
      ? [
          {
            key: "account",
            date: sale.entryDate,
            label: "From account payments",
            sub: "Applied oldest invoice first",
            amount: balance.allocated,
            sign: "+",
            done: true,
            href: `/customers/${sale.customerId}` as string | undefined,
          },
        ]
      : []),
  ].sort((a, b) => a.date.getTime() - b.date.getTime());

  const activity = [
    { label: "Entered", who: sale.createdBy.name, at: sale.createdAt, icon: CircleDot, tone: "text-slate-400" },
    ...(sale.approvedBy && sale.approvedAt ? [{ label: "Approved", who: sale.approvedBy.name, at: sale.approvedAt, icon: CheckCircle2, tone: "text-emerald-600" }] : []),
    ...(sale.cancelledBy && sale.cancelledAt ? [{ label: "Cancelled", who: sale.cancelledBy.name, at: sale.cancelledAt, icon: XCircle, tone: "text-red-600" }] : []),
  ];

  return (
    <div className="max-w-6xl space-y-5">
      <PageHeader
        back={{ href: "/sales", label: "Back to Sales" }}
        title={sale.invoiceNo ? `Invoice ${sale.invoiceNo}` : "Sale (not yet approved)"}
        description={`${name} · ${formatDate(sale.entryDate)}`}
        actions={
          <>
            {sale.invoiceNo && (
              <>
                <LinkButton href={`/sales/${sale.id}/invoice`} variant="secondary">
                  <Printer className="h-4 w-4" /> Print
                </LinkButton>
                <a
                  href={`/api/sales/${sale.id}/invoice-pdf`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  <FileDown className="h-4 w-4" /> PDF
                </a>
              </>
            )}
            {sale.status === "APPROVED" && canEnter && (
              <LinkButton href={`/returns/new?saleId=${sale.id}`} variant="secondary">
                <RotateCcw className="h-4 w-4" /> Return goods
              </LinkButton>
            )}
            {sale.status === "APPROVED" && canEnter && due.gt(0) && !retail && (
              <LinkButton href={`/payments/new?type=CUSTOMER_IN&partyId=${sale.customerId}&saleId=${sale.id}`}>
                <Banknote className="h-4 w-4" /> Receive payment
              </LinkButton>
            )}
          </>
        }
      />

      {sale.status === "PENDING" && priceChanged && hasPermission(role, "entries:approve") && (
        <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          Prices on this sale differ from the catalog price or include discounts (highlighted below). Check them before approving.
        </p>
      )}

      <EditedNote entity="Sale" id={sale.id} />

      <EntryChangeBox type="SALE" id={sale.id} status={sale.status} createdById={sale.createdById} />

      <WorkflowPanel
        type="SALE"
        id={sale.id}
        status={sale.status}
        canApprove={hasPermission(role, "entries:approve")}
        canCancel={hasPermission(role, "entries:edit_approved")}
        editHref={sale.createdById === session.user.id ? `/sales/new?edit=${sale.id}` : undefined}
        approvedEditHref={hasPermission(role, "entries:edit_approved") ? `/sales/new?edit=${sale.id}` : undefined}
        rejectReason={sale.rejectReason}
        cancelReason={sale.cancelReason}
      />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* ---------------- Invoice ---------------- */}
        <div className="min-w-0 space-y-5">
          <section className={card}>
            {/* Buyer + invoice facts */}
            <div className="grid gap-5 border-b border-slate-100 p-5 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div className="flex min-w-0 items-start gap-3.5">
                <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${retailBadge ? "bg-sky-50 text-sky-600" : "bg-indigo-50 text-indigo-600"}`}>
                  {retailBadge ? <ShoppingBag className="h-5 w-5" /> : <Store className="h-5 w-5" />}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{retailBadge ? "Retail buyer · walk-in" : retail ? "Buyer · no customer account" : "Shop customer"}</p>
                  {retail ? (
                    <p className="truncate text-lg font-semibold text-slate-900">{name}</p>
                  ) : (
                    <Link href={`/customers/${sale.customerId}`} className="block truncate text-lg font-semibold text-slate-900 hover:text-indigo-700 hover:underline">
                      {name}
                    </Link>
                  )}
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600">
                    {phone && (
                      <a href={`tel:${phone}`} className="inline-flex items-center gap-1.5 hover:text-indigo-700">
                        <Phone className="h-3.5 w-3.5 text-slate-400" /> {phone}
                      </a>
                    )}
                    {address && (
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-slate-400" /> {address}
                      </span>
                    )}
                    {!phone && !address && <span className="text-slate-400">No contact details</span>}
                  </div>
                  {account && account.due.gt(0) && (
                    <p className="mt-2 inline-flex rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
                      Account due (all invoices): {money(account.due)}
                    </p>
                  )}
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:text-right">
                <div>
                  <dt className="text-xs text-slate-500">Invoice no.</dt>
                  <dd className="font-mono font-semibold text-slate-900">{sale.invoiceNo ?? "On approval"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Date</dt>
                  <dd className="font-medium text-slate-900">{formatDate(sale.entryDate)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Status</dt>
                  <dd className="mt-0.5">
                    <StatusBadge status={sale.status} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Quantity</dt>
                  <dd className="font-medium text-slate-900">
                    {totalSqft.gt(0) ? `${num(totalSqft.toNumber())} sq ft` : formatPieces(totalPieces)}
                    {totalSqft.gt(0) && <span className="block text-xs font-normal text-slate-500">{formatPieces(totalPieces)}</span>}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Lines */}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="w-10 px-5 py-2.5">#</th>
                    <th className="px-3 py-2.5">Product</th>
                    <th className="px-3 py-2.5 text-right">Quantity</th>
                    <th className="px-3 py-2.5 text-right">Rate</th>
                    {canCost && <th className="px-3 py-2.5 text-right">Cost / pc</th>}
                    <th className="px-5 py-2.5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {kept.items.map((i, idx) => {
                    const changed = !i.unitPrice.equals(i.listUnitPrice);
                    const boxes = boxNote(i.quantity, { unitsPerBox: i.unitsPerBox });
                    const area = hasSqftSize(i.unitsPerBox, i.sqftPerBox) ? sqftOf(i.quantity, i.unitsPerBox, i.sqftPerBox).toDecimalPlaces(2).toNumber() : null;
                    const sqft = i.priceBasis === "SQFT" ? sqftOf(i.quantity, i.unitsPerBox, i.sqftPerBox).toDecimalPlaces(2).toNumber() : null;
                    return (
                      <tr key={i.id} className="align-top">
                        <td className="px-5 py-3 text-slate-400">{idx + 1}</td>
                        <td className="px-3 py-3">
                          <span className="block font-medium text-slate-900">{i.variant.product.name}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                            <span className="font-mono">{i.variant.sku}</span>
                            {i.batch && <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">Batch {i.batch}</span>}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {sqft !== null ? (
                            <>
                              <span className="font-semibold text-slate-900">{num(sqft)} sq ft</span>
                              <span className="block text-xs text-slate-500">{formatPieces(i.quantity)}</span>
                            </>
                          ) : (
                            <>
                              <span className="font-semibold text-slate-900">{formatPieces(i.quantity)}</span>
                              {area !== null && <span className="block text-xs text-slate-500">{num(area)} sq ft</span>}
                            </>
                          )}
                          {boxes && <span className="block text-xs text-slate-400">{boxes}</span>}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          <span className={changed ? "font-semibold text-amber-700" : "text-slate-800"}>
                            {money(i.unitPrice)}
                            <span className="text-xs font-normal text-slate-400">{perLabel(i.priceBasis)}</span>
                          </span>
                          {changed && <span className="block text-xs text-slate-400 line-through">{money(i.listUnitPrice)}</span>}
                        </td>
                        {canCost && (
                          <td className="px-3 py-3 text-right tabular-nums text-slate-600">
                            {i.costAtSale ? money(i.costAtSale) : <span className="text-xs text-slate-400">on approval</span>}
                          </td>
                        )}
                        <td className="px-5 py-3 text-right tabular-nums">
                          <span className="font-semibold text-slate-900">{money(i.lineTotal)}</span>
                          {!i.discount.isZero() && <span className="block text-xs text-amber-700">less {money(i.discount)}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Totals + note */}
            <div className="grid gap-5 border-t border-slate-100 bg-slate-50/60 p-5 sm:grid-cols-[minmax(0,1fr)_280px]">
              <div>
                {sale.note && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-700">
                      <StickyNote className="h-3.5 w-3.5" /> Note
                    </span>
                    {sale.note}
                  </div>
                )}
              </div>
              <dl className="space-y-1.5 text-sm">
                <Line label="Subtotal">{money(kept.subtotal)}</Line>
                {!kept.discount.isZero() && <Line label="Discount">− {money(kept.discount)}</Line>}
                <div className="flex items-baseline justify-between border-t border-slate-200 pt-2">
                  <dt className="font-semibold text-slate-900">Total</dt>
                  <dd className="text-xl font-bold tabular-nums text-slate-900">{money(kept.total)}</dd>
                </div>
                {live && <Line label="Received">{money(received)}</Line>}
                {live && (
                  <div className={`flex items-baseline justify-between rounded-lg px-3 py-2 ${due.gt(0) ? "bg-amber-100/70" : "bg-emerald-100/70"}`}>
                    <dt className={`font-semibold ${due.gt(0) ? "text-amber-900" : "text-emerald-900"}`}>{due.gt(0) ? "Balance due" : "Fully paid"}</dt>
                    <dd className={`font-bold tabular-nums ${due.gt(0) ? "text-amber-900" : "text-emerald-900"}`}>{money(due.gt(0) ? due : ZERO)}</dd>
                  </div>
                )}
              </dl>
            </div>
          </section>
        </div>

        {/* ---------------- Sidebar ---------------- */}
        <aside className="space-y-5 lg:sticky lg:top-20 lg:self-start">
          <section className={card}>
            <p className={cardHead}>Payment</p>
            <div className="px-5 py-4">
              {!live ? (
                <p className="text-sm text-slate-500">{sale.status === "CANCELLED" ? "Cancelled: nothing is owed on this invoice." : "Not counted: this sale was rejected."}</p>
              ) : (
                <>
                  <div className="flex items-baseline justify-between">
                    <span className={`text-2xl font-bold tabular-nums ${due.gt(0) ? "text-amber-700" : "text-emerald-700"}`}>{due.gt(0) ? money(due) : "Paid"}</span>
                    {received.gt(0) && <span className="text-xs text-slate-500">{Math.round(pct)}% paid</span>}
                  </div>
                  {received.gt(0) && (
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                  <p className="mt-1.5 text-xs text-slate-500">
                    {money(received)} received of {money(net)}
                    {sale.status === "PENDING" ? " · counts once approved" : ""}
                  </p>
                </>
              )}

              <ol className="mt-4 space-y-3 border-t border-slate-100 pt-4">
                {moneyEvents.length === 0 && <li className="text-sm text-slate-500">No payments or returns yet.</li>}
                {moneyEvents.map((e) => {
                  const body = (
                    <>
                      <span className="min-w-0">
                        <span className={`block text-sm font-medium ${e.done ? "text-slate-800" : "text-slate-400"}`}>{e.label}</span>
                        <span className="block text-xs text-slate-400">
                          {formatDate(e.date)} · {e.sub}
                        </span>
                      </span>
                      <span className={`shrink-0 text-sm font-semibold tabular-nums ${!e.done ? "text-slate-400" : e.sign === "+" ? "text-emerald-700" : "text-amber-700"}`}>
                        {e.sign} {money(e.amount)}
                      </span>
                    </>
                  );
                  return (
                    <li key={e.key}>
                      {e.href ? (
                        <Link href={e.href} className="-mx-2 flex items-start justify-between gap-3 rounded-lg px-2 py-1 hover:bg-slate-50">
                          {body}
                        </Link>
                      ) : (
                        <div className="flex items-start justify-between gap-3 py-1">{body}</div>
                      )}
                    </li>
                  );
                })}
              </ol>

              {sale.status === "APPROVED" && canEnter && due.gt(0) && !retail && (
                <Link
                  href={`/payments/new?type=CUSTOMER_IN&partyId=${sale.customerId}&saleId=${sale.id}`}
                  className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
                >
                  <Banknote className="h-4 w-4" /> Receive payment
                </Link>
              )}
            </div>
          </section>

          {canCost && sale.status === "APPROVED" && (
            <section className={card}>
              <p className={`${cardHead} flex items-center gap-1.5`}>
                <TrendingUp className="h-3.5 w-3.5" /> Profit
              </p>
              <dl className="space-y-1.5 px-5 py-4 text-sm">
                <Line label="Sales">{money(sale.total)}</Line>
                <Line label="Cost of goods">− {money(cogs)}</Line>
                <div className="flex items-baseline justify-between border-t border-slate-100 pt-2">
                  <dt className="font-semibold text-slate-900">Gross profit</dt>
                  <dd className={`text-lg font-bold tabular-nums ${profit.isNegative() ? "text-red-700" : "text-emerald-700"}`}>{money(profit)}</dd>
                </div>
                {!sale.total.isZero() && <p className="text-right text-xs text-slate-500">{profit.div(sale.total).times(100).toFixed(1)}% margin · before returns</p>}
              </dl>
            </section>
          )}

          <section className={card}>
            <p className={cardHead}>Activity</p>
            <ol className="space-y-3 px-5 py-4">
              {activity.map((a) => (
                <li key={a.label} className="flex items-start gap-2.5">
                  <a.icon className={`mt-0.5 h-4 w-4 shrink-0 ${a.tone}`} />
                  <span className="text-sm">
                    <span className="font-medium text-slate-800">{a.label}</span> <span className="text-slate-500">by {a.who}</span>
                    <span className="block text-xs text-slate-400">{formatDateTime(a.at)}</span>
                  </span>
                </li>
              ))}
              {sale.status === "PENDING" && (
                <li className="flex items-start gap-2.5">
                  <CircleDot className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                  <span className="text-sm text-slate-500">Waiting for the Admin to approve</span>
                </li>
              )}
            </ol>
          </section>
        </aside>
      </div>
    </div>
  );
}

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="tabular-nums text-slate-800">{children}</dd>
    </div>
  );
}
