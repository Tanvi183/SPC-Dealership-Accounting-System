import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { Decimal, ZERO, dec } from "@/lib/money";
import { todayKey } from "@/lib/entries/list-query";
import { assertEditable, dateKeyOf } from "@/lib/entries/prefill";
import { PageHeader } from "@/components/page-header";
import { buyerLabel } from "@/lib/walk-in";
import { RETAIL_SALES } from "@/lib/features";
import { Table, td, tdNum, th } from "@/components/entries/ui";
import { ReturnForm, type ReturnFormValues, type ReturnSaleLine } from "../return-form";

export default async function NewReturnPage({ searchParams }: { searchParams: Promise<{ saleId?: string; edit?: string; q?: string }> }) {
  const session = await requirePagePermission("entries:create");
  const sp = await searchParams;
  const currency = await getCurrency();

  let initial: ReturnFormValues = { date: await todayKey(), refundType: "REDUCE_DUE", paymentMethod: "CASH", reason: "", note: "", lines: [] };
  let saleId = sp.saleId;
  if (sp.edit) {
    const ret = await prisma.saleReturn.findUnique({ where: { id: sp.edit }, include: { items: true } });
    assertEditable(ret, session.user.id, `/returns/${sp.edit}`);
    saleId = ret.saleId;
    initial = {
      date: await dateKeyOf(ret.entryDate),
      refundType: ret.refundType,
      paymentMethod: ret.paymentMethod,
      reason: ret.reason,
      note: ret.note ?? "",
      lines: ret.items.map((i) => ({ saleItemId: i.saleItemId, unit: "PIECE", quantity: i.quantity.toString(), condition: i.condition })),
    };
  }

  if (!saleId) {
    const q = sp.q?.trim();
    const sales = await prisma.sale.findMany({
      where: {
        status: "APPROVED",
        // Retail selling is off (lib/features): only shop customers' invoices are offered.
        ...(RETAIL_SALES ? {} : { customer: { isWalkIn: false } }),
        ...(q
          ? { OR: [{ invoiceNo: { contains: q, mode: "insensitive" } }, { customer: { name: { contains: q, mode: "insensitive" } } }, { buyerName: { contains: q, mode: "insensitive" } }] }
          : {}),
      },
      orderBy: { entryDate: "desc" },
      take: 30,
      include: { customer: { select: { name: true, isWalkIn: true } } },
    });
    // What is left on each invoice after earlier approved returns.
    const returnedTotals = sales.length
      ? await prisma.saleReturn.groupBy({ by: ["saleId"], where: { status: "APPROVED", saleId: { in: sales.map((s) => s.id) } }, _sum: { total: true } })
      : [];
    const returnedOf = new Map(returnedTotals.map((g) => [g.saleId, g._sum.total ?? ZERO]));
    return (
      <div className="max-w-4xl">
        <PageHeader back={{ href: "/returns", label: "Back to Returns" }} title="New return" description="Choose the approved invoice the goods were sold on." />
        <form method="GET" className="mb-4 flex gap-2">
          <input name="q" defaultValue={q ?? ""} placeholder="Invoice no. or customer" className="w-full max-w-sm rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
          <button className="rounded-lg bg-slate-900 px-4 py-1.5 text-sm font-semibold text-white">Search</button>
        </form>
        <Table
          head={
            <tr>
              <th className={th}>Date</th>
              <th className={th}>Invoice</th>
              <th className={th}>Customer</th>
              <th className={`${th} text-right`}>Left after returns</th>
              <th className={th}></th>
            </tr>
          }
          empty="No approved invoices found."
        >
          {sales.map((s) => {
            const returned = returnedOf.get(s.id) ?? ZERO;
            const left = Decimal.max(s.total.minus(returned), ZERO);
            return (
            <tr key={s.id}>
              <td className={td}>{formatDate(s.entryDate)}</td>
              <td className={`${td} font-mono`}>{s.invoiceNo}</td>
              <td className={td}>{s.customer.isWalkIn ? `${buyerLabel(s)}${RETAIL_SALES ? " (retail)" : ""}` : s.customer.name}</td>
              <td className={tdNum}>
                {formatCurrency(left, currency)}
                {returned.gt(0) && (
                  <span className="block text-xs font-normal text-slate-400">
                    of {formatCurrency(s.total, currency)} · {formatCurrency(returned, currency)} returned
                  </span>
                )}
              </td>
              <td className={td}>
                {left.gt(0) ? (
                  <Link href={`/returns/new?saleId=${s.id}`} className="font-medium text-indigo-700 hover:underline">
                    Return items
                  </Link>
                ) : (
                  <span className="text-xs text-slate-400">All returned</span>
                )}
              </td>
            </tr>
            );
          })}
        </Table>
      </div>
    );
  }

  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    include: {
      customer: { select: { name: true, isWalkIn: true } },
      items: { orderBy: { id: "asc" }, include: { variant: { select: { sku: true, product: { select: { name: true } } } } } },
    },
  });
  if (!sale || sale.status !== "APPROVED" || !sale.invoiceNo) notFound();
  // A retail sale has no account: its returns are always refunded in cash.
  if (sale.customer.isWalkIn) initial = { ...initial, refundType: "CASH_REFUND" };
  const already = await prisma.saleReturnItem.groupBy({
    by: ["saleItemId"],
    where: {
      saleItemId: { in: sale.items.map((i) => i.id) },
      saleReturn: { status: { in: ["PENDING", "APPROVED"] }, ...(sp.edit ? { id: { not: sp.edit } } : {}) },
    },
    _sum: { quantity: true },
  });
  const returned = new Map(already.map((a) => [a.saleItemId, dec(a._sum.quantity ?? 0)]));
  const saleLines: ReturnSaleLine[] = sale.items.map((i) => ({
    saleItemId: i.id,
    sku: i.variant.sku,
    productName: i.variant.product.name,
    batch: i.batch,
    unitsPerBox: i.unitsPerBox.toNumber(),
    sqftPerBox: i.sqftPerBox.toNumber(),
    soldPieces: i.quantity.toNumber(),
    returnablePieces: i.quantity.minus(returned.get(i.id) ?? 0).toNumber(),
    valuePerPiece: i.quantity.isZero() ? 0 : i.lineTotal.div(i.quantity).toNumber(),
  }));

  return (
    <div className="max-w-5xl">
      <PageHeader back={{ href: "/returns", label: "Back to Returns" }} title={sp.edit ? "Fix and resubmit return" : "New return"} description={`${sale.customer.isWalkIn ? `${buyerLabel(sale)}${RETAIL_SALES ? " (retail)" : ""}` : sale.customer.name} · invoice dated ${formatDate(sale.entryDate)}`} />
      <ReturnForm
        saleId={sale.id}
        invoiceNo={sale.invoiceNo}
        saleLines={saleLines}
        initial={initial}
        editId={sp.edit}
        isAdmin={session.user.role === "ADMIN"}
        currency={currency}
        cashOnly={sale.customer.isWalkIn}
      />
    </div>
  );
}
