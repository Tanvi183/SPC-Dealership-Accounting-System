import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { formatDate } from "@/lib/format";
import { canSeeEntry } from "@/lib/entries/access";
import { netOfApprovedReturns } from "@/lib/sale-returns";
import { buildInvoiceView, INVOICE_MIN_ROWS } from "@/lib/invoice";
import { invoiceSettlement } from "@/lib/balances";
import { PrintButton } from "@/components/entries/print-button";

/**
 * Printable invoice, laid out like a printed invoice book (same content as the PDF, from the same
 * builder). Letterhead, bank details and signatory come from Settings. Never shows cost.
 */
export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePagePermission("catalog:view");
  const { id } = await params;
  const [sale, setting] = await Promise.all([
    prisma.sale.findUnique({
      where: { id },
      include: {
        customer: true,
        items: { orderBy: { id: "asc" }, include: { variant: { select: { sku: true, product: { select: { name: true } } } } } },
      },
    }),
    prisma.setting.findUnique({ where: { id: "default" } }),
  ]);
  if (!sale || !sale.invoiceNo || !canSeeEntry({ id: session.user.id, role: session.user.role }, sale)) notFound();
  // The customer's copy lists only what was kept: returned goods come off the lines and the total.
  const net = await netOfApprovedReturns(prisma, sale);
  const settlement = await invoiceSettlement(prisma, sale.id);
  const v = buildInvoiceView({ ...sale, ...net, settlement, invoiceNo: sale.invoiceNo, date: formatDate(sale.entryDate) }, setting);
  const blanks = Math.max(0, INVOICE_MIN_ROWS - v.rows.length);
  const brand = "text-[#0f4d5c]";

  return (
    <div className="mx-auto max-w-3xl print:max-w-none">
      <div className="mb-4 flex justify-end gap-2 print:hidden">
        <a
          href={`/api/sales/${sale.id}/invoice-pdf`}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f4d5c] px-3.5 py-2 text-sm font-semibold text-white hover:bg-[#0b3a46]"
        >
          Download PDF
        </a>
        <PrintButton label="Print" />
      </div>

      <article className="relative overflow-hidden border border-slate-200 bg-white text-sm text-slate-900 shadow-sm print:border-0 print:shadow-none">
        <div className="h-1.5 bg-[#0f4d5c]" />
        <div className="px-4 pb-8 pt-7 sm:px-10 print:px-2">
          {/* Letterhead */}
          <header className="relative text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.jpg" alt="" className="absolute left-0 top-0 hidden h-20 w-20 sm:block print:block" />
            <h1 className={`text-4xl font-extrabold uppercase tracking-wide ${brand}`}>{v.business}</h1>
            {v.tagline && <p className="mt-1 italic text-slate-600">{v.tagline}</p>}
            <div className="mt-1.5 space-y-0.5 text-xs text-slate-600">
              {v.address && <p>{v.address}</p>}
              {v.phone && <p>Phone: {v.phone}</p>}
              {v.website && <p>{v.website}</p>}
            </div>
          </header>
          <div className="mt-4 border-t-2 border-slate-700" />
          <div className="-mt-3 flex justify-center">
            <span className="bg-[#0f4d5c] px-5 py-1 text-sm font-bold tracking-[0.2em] text-white">INVOICE</span>
          </div>

          {/* To / date */}
          <section className="mt-5 flex items-start justify-between gap-6">
            <div className="flex gap-2">
              <span className="font-bold">To:</span>
              <div>
                <p className="text-base font-bold">{v.customer.name}</p>
                {v.customer.address && <p className="text-xs text-slate-600">{v.customer.address}</p>}
                {v.customer.phone && <p className="text-xs text-slate-600">Phone: {v.customer.phone}</p>}
              </div>
            </div>
            <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-right">
              <dt className="font-bold">Date:</dt>
              <dd>{v.date}</dd>
              <dt className="font-bold">Invoice No:</dt>
              <dd className="font-mono">{v.invoiceNo}</dd>
            </dl>
          </section>

          {v.cancelled && (
            <p className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -rotate-12 rounded border-4 border-red-600 px-6 py-1 text-5xl font-black text-red-600/70">
              CANCELLED
            </p>
          )}

          {/* Items */}
          {/* On a phone the item table scrolls sideways inside the invoice instead of being cut off. */}
          <div className="mt-5 overflow-x-auto print:overflow-visible">
          <table className="w-full min-w-[34rem] border-collapse border border-slate-500 text-left print:min-w-0">
            <thead>
              <tr className="bg-[#0f4d5c] text-xs font-bold text-white">
                <th className="w-14 border border-slate-500 px-2 py-2 text-center">SL NO</th>
                <th className="border border-slate-500 px-2 py-2">Description Of Work</th>
                <th className="w-32 border border-slate-500 px-2 py-2 text-center">Quantity</th>
                <th className="w-28 border border-slate-500 px-2 py-2 text-right">Rate ({v.cur})</th>
                <th className="w-32 border border-slate-500 px-2 py-2 text-right">Amount ({v.cur})</th>
              </tr>
            </thead>
            <tbody>
              {v.rows.map((r) => (
                <tr key={r.sl} className="h-11 align-middle">
                  <td className="border-x border-b border-slate-300 border-x-slate-500 px-2 text-center">{r.sl}</td>
                  <td className="border-x border-b border-slate-300 border-x-slate-500 px-2">
                    <p className="font-semibold leading-tight">{r.description}</p>
                    {r.detail && <p className="text-[11px] leading-tight text-slate-500">{r.detail}</p>}
                  </td>
                  <td className="border-x border-b border-slate-300 border-x-slate-500 px-2 text-center">
                    <p className="font-semibold leading-tight tabular-nums">{r.qty}</p>
                    {r.qtySub && <p className="text-[11px] leading-tight text-slate-500 tabular-nums">{r.qtySub}</p>}
                  </td>
                  <td className="border-x border-b border-slate-300 border-x-slate-500 px-2 text-right">
                    <p className="leading-tight tabular-nums">{r.rate}</p>
                    <p className="text-[11px] leading-tight text-slate-500">{r.rateUnit}</p>
                  </td>
                  <td className="border-x border-b border-slate-300 border-x-slate-500 px-2 text-right font-semibold tabular-nums">{r.amount}</td>
                </tr>
              ))}
              {Array.from({ length: blanks }, (_, i) => (
                <tr key={`blank-${i}`} className="h-11">
                  {Array.from({ length: 5 }, (_, c) => (
                    <td key={c} className="border-x border-b border-slate-300 border-x-slate-500" />
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-500 bg-slate-50">
                <td colSpan={2} className="border border-slate-500 px-2 py-1.5 text-right text-xs font-bold uppercase tracking-wide text-slate-600">
                  Total quantity
                </td>
                <td className="border border-slate-500 px-2 py-1.5 text-center tabular-nums">
                  <p className="font-bold leading-tight">{v.totalQty.pcs}</p>
                  {v.totalQty.sqft && <p className="text-xs font-bold leading-tight text-[#0f4d5c]">{v.totalQty.sqft}</p>}
                </td>
                <td colSpan={2} className="border border-slate-500" />
              </tr>
            </tfoot>
          </table>
          </div>

          {/* Totals + in words */}
          <section className="flex items-start justify-between gap-6">
            <div className="max-w-[55%] pt-3">
              <p className="text-xs font-bold text-slate-600">In words:</p>
              <p className="font-medium">{v.inWords}</p>
              {v.note && <p className="mt-2 text-xs text-slate-500">Note: {v.note}</p>}
            </div>
            <table className="w-60 border-collapse border border-t-0 border-slate-500 tabular-nums">
              <tbody>
                {v.subtotal && <TotalRow label={`Subtotal ${v.cur}`} value={v.subtotal} />}
                {v.discount && <TotalRow label={`Discount ${v.cur}`} value={`- ${v.discount}`} />}
                <TotalRow label={`Total ${v.cur}`} value={v.total} strong />
                <TotalRow label={`${v.paidLabel} ${v.cur}`} value={v.paid} />
                {v.paymentDiscount && <TotalRow label={`Discount ${v.cur}`} value={`- ${v.paymentDiscount}`} />}
                <TotalRow label={`Balance ${v.cur}`} value={v.balance} strong shade />
              </tbody>
            </table>
          </section>

          {/* Bank details */}
          {v.bank.length > 0 && (
            <section className="mt-8">
              <p className={`text-sm font-bold ${brand}`}>Bank Details</p>
              {v.bank.map((l, i) => (
                <p key={i} className="text-xs text-slate-700">
                  {l}
                </p>
              ))}
            </section>
          )}

          {/* Signatures */}
          <footer className="mt-16 grid grid-cols-3 gap-10 text-center">
            <Signature label="Received by" />
            <Signature label="Delivery" />
            <Signature label={`For ${v.business}`}>
              {v.signatory.name && <p className="mt-1 text-xs font-semibold">{v.signatory.name}</p>}
              {v.signatory.title && <p className="text-xs text-slate-500">{v.signatory.title}</p>}
              {v.signatory.phone && <p className="text-xs text-slate-500">{v.signatory.phone}</p>}
            </Signature>
          </footer>
          <p className="mt-8 text-center text-xs text-slate-400">Thank you for your business.</p>
        </div>
        <div className="h-1.5 bg-[#0f4d5c]" />
      </article>
    </div>
  );
}

function TotalRow({ label, value, strong, shade }: { label: string; value: string; strong?: boolean; shade?: boolean }) {
  return (
    <tr className={shade ? "bg-[#e5f1f4]" : undefined}>
      <th className="border border-slate-500 px-2 py-1.5 text-right text-xs font-bold">{label}</th>
      <td className={`w-32 border border-slate-500 px-2 py-1.5 text-right ${strong ? "font-bold" : ""}`}>{value}</td>
    </tr>
  );
}

function Signature({ label, children }: { label: string; children?: React.ReactNode }) {
  return (
    <div>
      <div className="border-t border-slate-700" />
      <p className="mt-1 text-sm font-bold">{label}</p>
      {children}
    </div>
  );
}
