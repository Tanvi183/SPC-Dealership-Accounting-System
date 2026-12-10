import { NextResponse, type NextRequest } from "next/server";
import type { EntryStatus, Prisma, RefundType } from "@prisma/client";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO, sum, type Decimal } from "@/lib/money";
import { visibleEntriesWhere } from "@/lib/entries/access";
import { hasSqftSize, sqftOf } from "@/lib/entries/lines";
import { entryDateWhere, readListParams, todayKey } from "@/lib/entries/list-query";
import { REFUND_LABEL } from "@/lib/modules/returns";
import { UNNAMED_BUYER } from "@/lib/walk-in";
import { buildBrandedPdf, type Tone } from "@/lib/export/branded-pdf";
import { buildBrandedXlsx } from "@/lib/export/branded-xlsx";

export const dynamic = "force-dynamic";

const STATUS: Record<EntryStatus, { label: string; tone: Tone }> = {
  APPROVED: { label: "Approved", tone: "green" },
  PENDING: { label: "Pending", tone: "amber" },
  REJECTED: { label: "Rejected", tone: "red" },
  CANCELLED: { label: "Cancelled", tone: "slate" },
  DRAFT: { label: "Draft", tone: "slate" },
};
const REFUNDS = Object.keys(REFUND_LABEL) as RefundType[];
// Shorter labels for the narrow PDF column.
const REFUND_SHORT: Record<RefundType, string> = { REDUCE_DUE: "Due reduced", CASH_REFUND: "Cash refund", CREDIT_NOTE: "Credit note" };

type Item = { quantity: Decimal; condition: "GOOD" | "DAMAGED"; saleItem: { unitsPerBox: Decimal; sqftPerBox: Decimal } };

/** Pieces (and sq ft, for items that have a size) back in good and damaged condition, as on the page. */
function tally(items: Item[]) {
  const t = { goodPcs: ZERO, damagedPcs: ZERO, goodSqft: ZERO, damagedSqft: ZERO };
  for (const i of items) {
    const sqft = hasSqftSize(i.saleItem.unitsPerBox, i.saleItem.sqftPerBox) ? sqftOf(i.quantity, i.saleItem.unitsPerBox, i.saleItem.sqftPerBox) : ZERO;
    if (i.condition === "GOOD") {
      t.goodPcs = t.goodPcs.plus(i.quantity);
      t.goodSqft = t.goodSqft.plus(sqft);
    } else {
      t.damagedPcs = t.damagedPcs.plus(i.quantity);
      t.damagedSqft = t.damagedSqft.plus(sqft);
    }
  }
  return t;
}

const num = (x: Decimal) => x.toNumber().toLocaleString("en-US", { maximumFractionDigits: 2 });
const withSqft = (pcs: Decimal, sqft: Decimal) => `${num(pcs)} pcs${sqft.gt(0) ? ` / ${num(sqft)} sq ft` : ""}`;

/**
 * GET /api/returns/export[?format=pdf] with the Returns page's filters (status, q, refund, from,
 * to) → the returns the viewer can see on that page, as .xlsx or .pdf.
 */
export async function GET(req: NextRequest) {
  let session;
  try {
    session = await requireAnyPermission(["catalog:view"]);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.message.startsWith("Authentication") ? 401 : 403 });
    }
    throw error;
  }
  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const asPdf = sp.format === "pdf";
  const p = readListParams(sp);
  const refund = REFUNDS.includes(p.raw.refund as RefundType) ? (p.raw.refund as RefundType) : undefined;
  const viewer = { id: session.user.id, role: session.user.role };

  const where: Prisma.SaleReturnWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(refund ? { refundType: refund } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q
      ? {
          OR: [
            { documentNo: { contains: p.q, mode: "insensitive" } },
            { sale: { invoiceNo: { contains: p.q, mode: "insensitive" } } },
            { sale: { buyerName: { contains: p.q, mode: "insensitive" } } },
            { customer: { name: { contains: p.q, mode: "insensitive" } } },
          ],
        }
      : {}),
    ...(p.status ? { status: p.status } : {}),
  };

  const [rows, currency, today, setting] = await Promise.all([
    prisma.saleReturn.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: 5000,
      include: {
        customer: { select: { name: true, isWalkIn: true } },
        sale: { select: { invoiceNo: true, buyerName: true } },
        createdBy: { select: { name: true } },
        items: { select: { quantity: true, condition: true, saleItem: { select: { unitsPerBox: true, sqftPerBox: true } } } },
      },
    }),
    getCurrency(),
    todayKey(),
    prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } }),
  ]);

  const business = setting?.businessName ?? "STONEXT";
  const generated = formatDate(today);
  const money = (v: number) => formatCurrency(v, currency);
  const n = (v: { toNumber(): number }) => Number(v.toNumber().toFixed(2));

  const approved = rows.filter((r) => r.status === "APPROVED");
  const pending = rows.filter((r) => r.status === "PENDING");
  const back = tally(approved.flatMap((r) => r.items));
  const returnedValue = n(sum(approved.map((r) => r.total)));
  const byRefund = (t: RefundType) => approved.filter((r) => r.refundType === t);
  const cashRefunded = n(sum(byRefund("CASH_REFUND").map((r) => r.refundAmount)));
  const dueReduced = n(sum(byRefund("REDUCE_DUE").map((r) => r.total)));
  const credited = n(sum(byRefund("CREDIT_NOTE").map((r) => r.total)));
  const count = (k: number) => `${k} return${k === 1 ? "" : "s"}`;

  const filters = [
    p.from || p.to ? `${p.from ? formatDate(p.from) : "Start"} to ${p.to ? formatDate(p.to) : "today"}` : "All dates",
    p.status ? STATUS[p.status].label : null,
    refund ? REFUND_LABEL[refund] : null,
    p.q ? `Search: "${p.q}"` : null,
  ].filter(Boolean) as string[];
  const subtitle = filters.join("  |  ");
  const title = "Product Returns";
  const empty = "No returns match these filters.";

  const cards: Array<{ label: string; value: number | string }> = [
    { label: "Returned value", value: returnedValue },
    { label: "Back to sellable", value: withSqft(back.goodPcs, back.goodSqft) },
    { label: "Damaged", value: withSqft(back.damagedPcs, back.damagedSqft) },
    { label: "Cash refunded", value: cashRefunded },
  ];
  const totals = [
    { label: `Returned value (${count(approved.length)})`, value: returnedValue, strong: true },
    ...(dueReduced ? [{ label: `Taken off dues (${count(byRefund("REDUCE_DUE").length)})`, value: dueReduced }] : []),
    ...(cashRefunded ? [{ label: `Cash refunded (${count(byRefund("CASH_REFUND").length)})`, value: cashRefunded }] : []),
    ...(credited ? [{ label: `Credit notes (${count(byRefund("CREDIT_NOTE").length)})`, value: credited }] : []),
    ...(pending.length ? [{ label: `Waiting for approval (${pending.length})`, value: n(sum(pending.map((r) => r.total))) }] : []),
  ];

  const data = rows.map((r) => {
    const t = tally(r.items);
    const live = r.status === "APPROVED" || r.status === "PENDING";
    const g = num(t.goodPcs), d = num(t.damagedPcs);
    const itemsShort = t.goodPcs.gt(0) && t.damagedPcs.gt(0) ? `${g} good, ${d} dmg` : t.damagedPcs.gt(0) ? `${d} pcs damaged` : `${g} pcs good`;
    return {
      date: formatDate(r.entryDate),
      doc: r.documentNo ?? "Draft",
      invoice: r.sale.invoiceNo ?? "",
      customer: r.customer.isWalkIn ? r.sale.buyerName || UNNAMED_BUYER : r.customer.name,
      reason: r.reason ?? "",
      itemsShort,
      good: t.goodPcs.gt(0) ? withSqft(t.goodPcs, t.goodSqft) : "",
      damaged: t.damagedPcs.gt(0) ? withSqft(t.damagedPcs, t.damagedSqft) : "",
      refund: REFUND_LABEL[r.refundType],
      refundShort: REFUND_SHORT[r.refundType],
      cash: r.refundType === "CASH_REFUND" ? n(r.refundAmount) : null,
      by: r.createdBy.name,
      status: STATUS[r.status],
      value: n(r.total),
      tone: (live ? "ink" : "slate") as Tone,
    };
  });

  const file = asPdf
    ? buildBrandedPdf({
        business,
        title,
        subtitle,
        generated,
        cards: cards.map((c) => ({ label: c.label, value: typeof c.value === "number" ? money(c.value) : c.value })),
        section: "Returns",
        columns: [
          { label: "Date", weight: 74 },
          { label: "Return", weight: 104, bold: true },
          { label: "Customer", weight: 96 },
          { label: "Items back", weight: 82, muted: true },
          { label: "Refund", weight: 76 },
          { label: "Status", weight: 70 },
          { label: "Value", weight: 76, align: "right" },
        ],
        rows: data.map((r) => ({
          cells: [r.date, r.doc, r.customer, r.itemsShort, r.refundShort, r.status.label, money(r.value)],
          tag: { col: 5, tone: r.status.tone },
          amountTone: r.tone,
        })),
        empty,
        totals: totals.map((t) => ({ ...t, value: money(t.value) })),
      })
    : buildBrandedXlsx({
        business,
        title,
        subtitle,
        generated,
        sheetName: "Returns",
        section: "Returns",
        cards,
        columns: [
          { label: "Date", width: 14, kind: "muted" },
          { label: "Return", width: 19, kind: "bold" },
          { label: "Invoice", width: 19 },
          { label: "Customer", width: 26 },
          { label: "Reason", width: 26, kind: "muted" },
          { label: "Good (back to stock)", width: 22 },
          { label: "Damaged", width: 22 },
          { label: "Refund", width: 16 },
          { label: "By", width: 18, kind: "muted" },
          { label: "Status", width: 14 },
          { label: `Cash back (${currency})`, width: 18, kind: "money" },
          { label: `Value (${currency})`, width: 17, kind: "money" },
        ],
        rows: data.map((r) => ({
          cells: [r.date, r.doc, r.invoice, r.customer, r.reason, r.good, r.damaged, r.refund, r.by, r.status.label, r.cash, r.value],
          tag: { col: 9, tone: r.status.tone },
          amountTone: r.tone,
        })),
        empty,
        totals,
      });

  await prisma.auditLog.create({
    data: {
      userId: session.user.id,
      action: "REPORT_EXPORTED",
      entity: "Report",
      entityId: "returns",
      after: { format: asPdf ? "pdf" : "xlsx", filters: subtitle },
      ip: await getRequestIp(),
    },
  });
  return new NextResponse(Buffer.from(file), {
    headers: {
      "Content-Type": asPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="spc-returns-${p.from ?? "all"}${p.to ? `_${p.to}` : ""}.${asPdf ? "pdf" : "xlsx"}"`,
      "Cache-Control": "no-store",
    },
  });
}
