import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { formatCurrency, formatDate } from "@/lib/format";
import { formatPieces } from "@/lib/ledger";
import { canSeeEntry } from "@/lib/entries/access";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { PrintButton } from "@/components/entries/print-button";

/**
 * Printable invoice (System Design 4.4) with a "Download PDF" file (built on the server) and a
 * browser Print button. Never shows cost.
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
  const currency = setting?.currency === "USD" ? "USD" : "BDT";

  return (
    <div className="mx-auto max-w-3xl bg-white p-8 text-sm text-slate-900 print:max-w-none print:p-0">
      <div className="mb-6 flex justify-end gap-2 print:hidden">
        <a
          href={`/api/sales/${sale.id}/invoice-pdf`}
          className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-rose-800"
        >
          Download PDF
        </a>
        <PrintButton label="Print" />
      </div>
      <header className="flex items-start justify-between border-b border-slate-300 pb-4">
        <div>
          <h1 className="text-xl font-bold">{setting?.businessName ?? "SPC Dealership"}</h1>
          {setting?.address && <p className="text-slate-600">{setting.address}</p>}
          {setting?.phone && <p className="text-slate-600">{setting.phone}</p>}
        </div>
        <div className="text-right">
          <p className="text-lg font-semibold">INVOICE</p>
          <p className="font-mono">{sale.invoiceNo}</p>
          <p>{formatDate(sale.entryDate)}</p>
          {sale.status === "CANCELLED" && <p className="mt-1 font-bold text-red-700">CANCELLED</p>}
        </div>
      </header>

      <section className="py-4">
        <p className="text-xs uppercase text-slate-500">Bill to</p>
        <p className="font-semibold">{sale.customer.name}</p>
        {sale.customer.phone && <p>{sale.customer.phone}</p>}
        {sale.customer.address && <p>{sale.customer.address}</p>}
      </section>

      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-y border-slate-300 text-xs uppercase text-slate-600">
            <th className="py-2">#</th>
            <th className="py-2">Item</th>
            <th className="py-2 text-right">Quantity</th>
            <th className="py-2 text-right">Rate / pc</th>
            <th className="py-2 text-right">Discount</th>
            <th className="py-2 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {sale.items.map((i, idx) => (
            <tr key={i.id} className="border-b border-slate-200">
              <td className="py-2">{idx + 1}</td>
              <td className="py-2">
                {i.variant.product.name} <span className="font-mono text-xs">({i.variant.sku})</span>
                {i.batch && <span className="block text-xs text-slate-500">Batch {i.batch}</span>}
              </td>
              <td className="py-2 text-right">{formatPieces(i.quantity)}</td>
              <td className="py-2 text-right">{formatCurrency(i.unitPrice, currency)}</td>
              <td className="py-2 text-right">{i.discount.isZero() ? "—" : formatCurrency(i.discount, currency)}</td>
              <td className="py-2 text-right">{formatCurrency(i.lineTotal, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="ml-auto mt-4 w-64 space-y-1">
        <p className="flex justify-between"><span>Subtotal</span><span>{formatCurrency(sale.subtotal, currency)}</span></p>
        <p className="flex justify-between"><span>Discount</span><span>{formatCurrency(sale.discount, currency)}</span></p>
        <p className="flex justify-between border-t border-slate-300 pt-1 font-bold"><span>Total</span><span>{formatCurrency(sale.total, currency)}</span></p>
        <p className="flex justify-between"><span>Paid ({PAYMENT_METHOD_LABEL[sale.paymentMethod]})</span><span>{formatCurrency(sale.paidAmount, currency)}</span></p>
        <p className="flex justify-between font-semibold"><span>Due</span><span>{formatCurrency(sale.total.minus(sale.paidAmount), currency)}</span></p>
      </div>

      <footer className="mt-16 flex justify-between text-xs text-slate-500">
        <span>Customer signature</span>
        <span>Authorised signature</span>
      </footer>
    </div>
  );
}
