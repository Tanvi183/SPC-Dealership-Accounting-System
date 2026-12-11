import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/format";
import { sum, type Decimal } from "@/lib/money";
import { entryDateWhere, type ListParams } from "@/lib/entries/list-query";
import { buyerLabel } from "@/lib/walk-in";
import { RETAIL_SALES } from "@/lib/features";

/** How many of each kind are read before merging; far more than this shop gives in any filter. */
const CAP = 2000;

export type DiscountKind = "INVOICE" | "PAYMENT" | "RECEIVED";

/** Which discounts to list: all, only those we gave customers, or only those the company gave us. */
export type DiscountShow = "all" | "given" | "received";

export const DISCOUNT_KIND_LABEL: Record<DiscountKind, string> = {
  INVOICE: "On invoice",
  PAYMENT: "On payment",
  RECEIVED: "From company",
};

export interface DiscountRow {
  key: string;
  date: Date;
  createdAt: Date;
  kind: DiscountKind;
  /** Invoice no. (given) or GRN no. (received), with its page. */
  docNo: string | null;
  docHref: string | null;
  party: string;
  partyHref: string | null;
  detail: string;
  href: string;
  discount: Decimal;
}

export function readDiscountShow(raw: string | undefined, canCost: boolean): DiscountShow {
  if (raw === "given") return "given";
  // Only roles that see purchase prices see what the company gave.
  if (raw === "received" && canCost) return "received";
  return "all";
}

/** The page's search and date filters, for each kind of discount. */
async function discountWheres(p: ListParams) {
  const dateWhere = await entryDateWhere(p);
  const q = p.q ? { contains: p.q, mode: "insensitive" as const } : null;
  const sale: Prisma.SaleWhereInput = {
    status: "APPROVED",
    discount: { gt: 0 },
    // Retail selling is off (lib/features): only shop customers' invoices are listed.
    ...(RETAIL_SALES ? {} : { customer: { isWalkIn: false } }),
    ...dateWhere,
    ...(q ? { OR: [{ invoiceNo: q }, { customer: { name: q } }, { buyerName: q }] } : {}),
  };
  const payment: Prisma.PaymentWhereInput = {
    status: "APPROVED",
    type: "CUSTOMER_IN",
    discount: { gt: 0 },
    ...dateWhere,
    ...(q ? { OR: [{ customer: { name: q } }, { sale: { invoiceNo: q } }, { discountReason: q }] } : {}),
  };
  const stockIn: Prisma.StockInWhereInput = {
    status: "APPROVED",
    discount: { gt: 0 },
    ...dateWhere,
    ...(q ? { OR: [{ documentNo: q }, { supplierRef: q }, { supplier: { name: q } }] } : {}),
  };
  return { sale, payment, stockIn };
}

/**
 * Every discount in one list, newest first, each with its document number: discounts given to
 * customers (on the invoice, or when they paid) and, for roles that see purchase prices, discounts
 * the company gave on a delivery (with its GRN). Feeds the Discounts page and its PDF / Excel.
 */
export async function loadDiscounts(opts: { p: ListParams; canCost: boolean; show: DiscountShow; currency: string }) {
  const { p, canCost, show, currency } = opts;
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);
  const where = await discountWheres(p);
  const wantGiven = show !== "received";
  const wantReceived = canCost && show !== "given";

  const [sales, payments, stockIns] = await Promise.all([
    wantGiven
      ? prisma.sale.findMany({
          where: where.sale,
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
        })
      : Promise.resolve([]),
    wantGiven
      ? prisma.payment.findMany({
          where: where.payment,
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
        })
      : Promise.resolve([]),
    wantReceived
      ? prisma.stockIn.findMany({
          where: where.stockIn,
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
  ]);

  const rows: DiscountRow[] = [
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
  return {
    rows,
    totals: {
      given: onInvoices.plus(onPayments),
      givenCount: sales.length + payments.length,
      onInvoices,
      invoiceCount: sales.length,
      onPayments,
      paymentCount: payments.length,
      received,
      receivedCount: stockIns.length,
    },
  };
}

/**
 * Counts for the filter tabs, whatever tab is open (only the date and search filters apply).
 * Cheap: three counts.
 */
export async function discountTabCounts(p: ListParams, canCost: boolean) {
  const where = await discountWheres(p);
  const [inv, pay, rec] = await Promise.all([
    prisma.sale.count({ where: where.sale }),
    prisma.payment.count({ where: where.payment }),
    canCost ? prisma.stockIn.count({ where: where.stockIn }) : Promise.resolve(0),
  ]);
  return { all: inv + pay + rec, given: inv + pay, received: rec };
}
