import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { sum, type Decimal } from "@/lib/money";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams } from "@/lib/entries/list-query";
import { buyerLabel } from "@/lib/walk-in";
import { RETAIL_SALES } from "@/lib/features";
import { PageHeader } from "@/components/page-header";
import { FilterBar, Pager, Table, td, tdNum, th } from "@/components/entries/ui";
import { StatTile } from "@/components/entries/list-kit";

/** How many of each kind are read before merging; far more than this shop gives in any filter. */
const CAP = 2000;

type Kind = "INVOICE" | "PAYMENT" | "RECEIVED";

const KIND: Record<Kind, { label: string; badge: string }> = {
  INVOICE: { label: "On invoice", badge: "bg-indigo-50 text-indigo-700 ring-indigo-200" },
  PAYMENT: { label: "On payment", badge: "bg-amber-50 text-amber-800 ring-amber-200" },
  RECEIVED: { label: "From company", badge: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
};

interface Row {
  key: string;
  date: Date;
  createdAt: Date;
  kind: Kind;
  /** Invoice no. (given) or GRN no. (received), with its page. */
  docNo: string | null;
  docHref: string | null;
  party: string;
  partyHref: string | null;
  detail: string;
  href: string;
  discount: Decimal;
}

/**
 * Every discount in one list, each with its document number: discounts given to customers (on the
 * invoice, or when they paid) and, for roles that see purchase prices, discounts the company gave
 * on a delivery (with its GRN).
 */
export default async function DiscountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const canCost = hasPermission(session.user.role, "catalog:view_cost");
  const p = readListParams(await searchParams);
  const dateWhere = await entryDateWhere(p);
  const q = p.q ? { contains: p.q, mode: "insensitive" as const } : null;

  const saleWhere: Prisma.SaleWhereInput = {
    status: "APPROVED",
    discount: { gt: 0 },
    // Retail selling is off (lib/features): only shop customers' invoices are listed.
    ...(RETAIL_SALES ? {} : { customer: { isWalkIn: false } }),
    ...dateWhere,
    ...(q ? { OR: [{ invoiceNo: q }, { customer: { name: q } }, { buyerName: q }] } : {}),
  };
  const payWhere: Prisma.PaymentWhereInput = {
    status: "APPROVED",
    type: "CUSTOMER_IN",
    discount: { gt: 0 },
    ...dateWhere,
    ...(q ? { OR: [{ customer: { name: q } }, { sale: { invoiceNo: q } }, { discountReason: q }] } : {}),
  };
  const stockInWhere: Prisma.StockInWhereInput = {
    status: "APPROVED",
    discount: { gt: 0 },
    ...dateWhere,
    ...(q ? { OR: [{ documentNo: q }, { supplierRef: q }, { supplier: { name: q } }] } : {}),
  };

  const [sales, payments, stockIns, currency] = await Promise.all([
    prisma.sale.findMany({
      where: saleWhere,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: CAP,
      select: {
        id: true,
        invoiceNo: true,
        entryDate: true,
        createdAt: true,
        subtotal: true,
        discount: true,
        buyerName: true,
        customerId: true,
        customer: { select: { name: true, isWalkIn: true } },
      },
    }),
    prisma.payment.findMany({
      where: payWhere,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: CAP,
      select: {
        id: true,
        entryDate: true,
        createdAt: true,
        amount: true,
        discount: true,
        discountReason: true,
        customerId: true,
        customer: { select: { name: true } },
        sale: { select: { id: true, invoiceNo: true } },
      },
    }),
    canCost
      ? prisma.stockIn.findMany({
          where: stockInWhere,
          orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
          take: CAP,
          select: {
            id: true,
            documentNo: true,
            supplierRef: true,
            entryDate: true,
            createdAt: true,
            subtotal: true,
            discount: true,
            supplier: { select: { name: true } },
          },
        })
      : Promise.resolve([]),
    getCurrency(),
  ]);
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);

  const rows: Row[] = [
    ...sales.map((s) => ({
      key: `s-${s.id}`,
      date: s.entryDate,
      createdAt: s.createdAt,
      kind: "INVOICE" as const,
      docNo: s.invoiceNo,
      docHref: `/sales/${s.id}`,
      party: s.customer.isWalkIn ? buyerLabel(s) : s.customer.name,
      partyHref: s.customer.isWalkIn ? null : `/customers/${s.customerId}`,
      detail: `Before discount ${money(s.subtotal)}`,
      href: `/sales/${s.id}`,
      discount: s.discount,
    })),
    ...payments.map((pm) => ({
      key: `p-${pm.id}`,
      date: pm.entryDate,
      createdAt: pm.createdAt,
      kind: "PAYMENT" as const,
      docNo: pm.sale?.invoiceNo ?? null,
      docHref: pm.sale ? `/sales/${pm.sale.id}` : null,
      party: pm.customer?.name ?? "-",
      partyHref: pm.customerId ? `/customers/${pm.customerId}` : null,
      detail: `${pm.discountReason ?? "On payment"} · cash received ${money(pm.amount)}`,
      href: `/payments/${pm.id}`,
      discount: pm.discount,
    })),
    ...stockIns.map((si) => ({
      key: `i-${si.id}`,
      date: si.entryDate,
      createdAt: si.createdAt,
      kind: "RECEIVED" as const,
      docNo: si.documentNo,
      docHref: `/stock-in/${si.id}`,
      party: si.supplier.name,
      partyHref: "/company",
      detail: `${si.supplierRef ? `Bill ${si.supplierRef} · ` : ""}goods ${money(si.subtotal)}`,
      href: `/stock-in/${si.id}`,
      discount: si.discount,
    })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime() || b.createdAt.getTime() - a.createdAt.getTime());

  const onInvoices = sum(sales.map((s) => s.discount));
  const onPayments = sum(payments.map((pm) => pm.discount));
  const received = sum(stockIns.map((si) => si.discount));
  const given = onInvoices.plus(onPayments);
  const page = rows.slice((p.page - 1) * PAGE_SIZE, p.page * PAGE_SIZE);
  const filtered = Boolean(p.q || p.from || p.to);
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Discounts"
        description={
          canCost
            ? "Every discount with its document: given to customers on an invoice or when they paid, and received from the company on a delivery."
            : "Every discount given to customers, with its invoice: on the invoice itself, or when the customer paid their due."
        }
      />

      <div className={`grid gap-4 sm:grid-cols-2 ${canCost ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}>
        <StatTile label="Total given" value={money(given)} hint={count(sales.length + payments.length, "discount")} tone={given.gt(0) ? "amber" : undefined} />
        <StatTile label="On invoices" value={money(onInvoices)} hint={count(sales.length, "invoice")} />
        <StatTile label="When customers paid" value={money(onPayments)} hint={count(payments.length, "payment")} />
        {canCost && <StatTile label="Received from company" value={money(received)} hint={count(stockIns.length, "delivery")} tone={received.gt(0) ? "green" : undefined} />}
      </div>

      <FilterBar action="/discounts" values={p.raw} statuses={false} search={canCost ? "Invoice / GRN no., name or reason" : "Invoice no., customer or reason"} />

      <Table
        head={
          <tr>
            <th className={th}>Date</th>
            <th className={th}>{canCost ? "Invoice / GRN no." : "Invoice no."}</th>
            <th className={th}>{canCost ? "Customer / company" : "Customer"}</th>
            <th className={th}>Kind</th>
            <th className={th}>Details</th>
            <th className={`${th} text-right`}>Discount</th>
          </tr>
        }
        empty={filtered ? "No discounts match these filters." : "No discounts yet."}
      >
        {page.map((r) => (
          <tr key={r.key} className="hover:bg-slate-50">
            <td className={`${td} whitespace-nowrap`}>{formatDate(r.date)}</td>
            <td className={`${td} whitespace-nowrap`}>
              {r.docNo && r.docHref ? (
                <Link href={r.docHref} className="font-mono text-xs font-semibold text-indigo-700 hover:underline">
                  {r.docNo}
                </Link>
              ) : (
                <span className="text-xs text-slate-400">General payment</span>
              )}
            </td>
            <td className={td}>
              {r.partyHref ? (
                <Link href={r.partyHref} className="font-medium text-slate-800 hover:text-indigo-700 hover:underline">
                  {r.party}
                </Link>
              ) : (
                <span className="font-medium text-slate-800">{r.party}</span>
              )}
            </td>
            <td className={td}>
              <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${KIND[r.kind].badge}`}>{KIND[r.kind].label}</span>
            </td>
            <td className={`${td} text-slate-600`}>
              <Link href={r.href} className="hover:text-indigo-700 hover:underline">
                {r.detail}
              </Link>
            </td>
            <td className={`${tdNum} font-semibold ${r.kind === "RECEIVED" ? "text-emerald-700" : "text-amber-700"}`}>
              {r.kind === "RECEIVED" ? "+" : "−"} {money(r.discount)}
            </td>
          </tr>
        ))}
      </Table>
      <Pager page={p.page} pageSize={PAGE_SIZE} total={rows.length} hrefFor={(n) => pageHref("/discounts", p.raw, n)} />
    </div>
  );
}
