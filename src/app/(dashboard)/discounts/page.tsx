import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO } from "@/lib/money";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams } from "@/lib/entries/list-query";
import { buyerLabel } from "@/lib/walk-in";
import { RETAIL_SALES } from "@/lib/features";
import { PageHeader } from "@/components/page-header";
import { FilterBar, Pager, Table, td, tdNum, th } from "@/components/entries/ui";
import { StatTile } from "@/components/entries/list-kit";

/** Every approved invoice that gave a discount, with the invoice as its reference. */
export default async function DiscountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePagePermission("catalog:view");
  const p = readListParams(await searchParams);

  const where: Prisma.SaleWhereInput = {
    status: "APPROVED",
    discount: { gt: 0 },
    // Retail selling is off (lib/features): only shop customers' invoices are listed.
    ...(RETAIL_SALES ? {} : { customer: { isWalkIn: false } }),
    ...(await entryDateWhere(p)),
    ...(p.q
      ? {
          OR: [
            { invoiceNo: { contains: p.q, mode: "insensitive" } },
            { customer: { name: { contains: p.q, mode: "insensitive" } } },
            { buyerName: { contains: p.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  // Discounts the Admin gave when a customer paid (not tied to an invoice total).
  const payWhere: Prisma.PaymentWhereInput = {
    status: "APPROVED",
    type: "CUSTOMER_IN",
    discount: { gt: 0 },
    ...(await entryDateWhere(p)),
    ...(p.q
      ? {
          OR: [
            { customer: { name: { contains: p.q, mode: "insensitive" } } },
            { sale: { invoiceNo: { contains: p.q, mode: "insensitive" } } },
            { discountReason: { contains: p.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [rows, count, totals, currency, payRows, payTotals] = await Promise.all([
    prisma.sale.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { invoiceNo: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        invoiceNo: true,
        entryDate: true,
        subtotal: true,
        discount: true,
        total: true,
        buyerName: true,
        customer: { select: { name: true, isWalkIn: true } },
      },
    }),
    prisma.sale.count({ where }),
    prisma.sale.aggregate({ where, _sum: { discount: true } }),
    getCurrency(),
    prisma.payment.findMany({
      where: payWhere,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: 200,
      select: {
        id: true,
        entryDate: true,
        amount: true,
        discount: true,
        discountReason: true,
        customer: { select: { name: true } },
        sale: { select: { invoiceNo: true } },
      },
    }),
    prisma.payment.aggregate({ where: payWhere, _sum: { discount: true }, _count: true }),
  ]);
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);

  return (
    <div className="space-y-5">
      <PageHeader title="Discounts" description="Discounts given on invoices, and discounts the Admin gave when customers paid their dues." />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Total discount"
          value={money(totals._sum.discount ?? ZERO)}
          hint={`${count} invoice${count === 1 ? "" : "s"}`}
          tone={count ? "amber" : undefined}
        />
        <StatTile
          label="Given on payments"
          value={money(payTotals._sum.discount ?? ZERO)}
          hint={`${payTotals._count} payment${payTotals._count === 1 ? "" : "s"}`}
          tone={payTotals._count ? "amber" : undefined}
        />
      </div>

      <FilterBar action="/discounts" values={p.raw} statuses={false} search="Invoice no. or customer" />

      <Table
        head={
          <tr>
            <th className={th}>Date</th>
            <th className={th}>Invoice</th>
            <th className={th}>Customer</th>
            <th className={`${th} text-right`}>Before discount</th>
            <th className={`${th} text-right`}>Discount</th>
            <th className={`${th} text-right`}>Invoice total</th>
          </tr>
        }
        empty={p.q || p.from || p.to ? "No discounts match these filters." : "No discounts yet."}
      >
        {rows.map((r) => (
          <tr key={r.id}>
            <td className={`${td} whitespace-nowrap`}>{formatDate(r.entryDate)}</td>
            <td className={td}>
              <Link href={`/sales/${r.id}`} className="font-mono text-xs font-semibold text-indigo-700 hover:underline">
                {r.invoiceNo}
              </Link>
            </td>
            <td className={td}>{r.customer.isWalkIn ? buyerLabel(r) : r.customer.name}</td>
            <td className={tdNum}>{money(r.subtotal)}</td>
            <td className={`${tdNum} font-semibold text-amber-700`}>− {money(r.discount)}</td>
            <td className={tdNum}>{money(r.total)}</td>
          </tr>
        ))}
      </Table>
      <Pager page={p.page} pageSize={PAGE_SIZE} total={count} hrefFor={(n) => pageHref("/discounts", p.raw, n)} />

      {payRows.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-2 text-sm font-semibold text-slate-900">Discounts given when customers paid</h2>
          <Table
            head={
              <tr>
                <th className={th}>Date</th>
                <th className={th}>Customer</th>
                <th className={th}>Invoice</th>
                <th className={th}>Reason</th>
                <th className={`${th} text-right`}>Cash received</th>
                <th className={`${th} text-right`}>Discount</th>
              </tr>
            }
            empty="None."
          >
            {payRows.map((r) => (
              <tr key={r.id}>
                <td className={`${td} whitespace-nowrap`}>{formatDate(r.entryDate)}</td>
                <td className={td}>{r.customer?.name ?? "-"}</td>
                <td className={td}>{r.sale?.invoiceNo ?? "General"}</td>
                <td className={`${td} text-slate-600`}>{r.discountReason ?? "-"}</td>
                <td className={tdNum}>
                  <Link href={`/payments/${r.id}`} className="hover:underline">
                    {money(r.amount)}
                  </Link>
                </td>
                <td className={`${tdNum} font-semibold text-amber-700`}>− {money(r.discount)}</td>
              </tr>
            ))}
          </Table>
        </section>
      )}
    </div>
  );
}
