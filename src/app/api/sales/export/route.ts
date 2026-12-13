import { NextResponse, type NextRequest } from "next/server";
import type { EntryStatus, Prisma } from "@prisma/client";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { Decimal, ZERO, sum } from "@/lib/money";
import { invoiceDues } from "@/lib/balances";
import { sqftOf } from "@/lib/entries/lines";
import { visibleEntriesWhere } from "@/lib/entries/access";
import { entryDateWhere, readListParams, todayKey } from "@/lib/entries/list-query";
import { buyerLabel } from "@/lib/walk-in";
import { saleDeductionsById } from "@/lib/sale-returns";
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

/**
 * GET /api/sales/export[?format=pdf] with the Sales page's filters (status, q, customerId, type,
 * from, to) → the invoices the viewer can see on that page, as .xlsx or .pdf.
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
  const customerId = p.raw.customerId;
  const type = p.raw.type === "retail" || p.raw.type === "shop" ? p.raw.type : undefined;
  const viewer = { id: session.user.id, role: session.user.role };

  const where: Prisma.SaleWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(customerId ? { customerId } : {}),
    ...(type ? { customer: { isWalkIn: type === "retail" } } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q
      ? {
          OR: [
            { invoiceNo: { contains: p.q, mode: "insensitive" } },
            { customer: { name: { contains: p.q, mode: "insensitive" } } },
            { buyerName: { contains: p.q, mode: "insensitive" } },
            { buyerPhone: { contains: p.q } },
            { customer: { phone: { contains: p.q } } },
          ],
        }
      : {}),
    ...(p.status ? { status: p.status } : {}),
  };

  const [rows, currency, today, setting, customer] = await Promise.all([
    prisma.sale.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: 5000,
      include: {
        customer: { select: { name: true, isWalkIn: true } },
        createdBy: { select: { name: true } },
        items: { select: { id: true, quantity: true, priceBasis: true, unitsPerBox: true, sqftPerBox: true } },
      },
    }),
    getCurrency(),
    todayKey(),
    prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } }),
    customerId ? prisma.customer.findUnique({ where: { id: customerId }, select: { name: true } }) : null,
  ]);

  const approved = rows.filter((r) => r.status === "APPROVED");
  const pending = rows.filter((r) => r.status === "PENDING");
  // True remaining due per invoice: after later payments and returns.
  const approvedIds = approved.map((r) => r.id);
  const [dues, deductions, returnLines] = await Promise.all([
    invoiceDues(prisma, approved),
    // Returns and payment discounts come off each invoice, as on the Sales page.
    saleDeductionsById(prisma, approvedIds),
    approvedIds.length
      ? prisma.saleReturnItem.findMany({
          where: { saleReturn: { saleId: { in: approvedIds }, status: "APPROVED" } },
          select: { saleItemId: true, quantity: true },
        })
      : Promise.resolve([]),
  ]);
  const returnedQty = new Map<string, Decimal>();
  for (const l of returnLines) returnedQty.set(l.saleItemId, (returnedQty.get(l.saleItemId) ?? ZERO).plus(l.quantity));
  const netTotal = (r: (typeof rows)[number]) => (r.status === "APPROVED" ? r.total.minus(deductions.get(r.id) ?? ZERO) : r.total);

  const business = setting?.businessName ?? "STONEXT";
  const generated = formatDate(today);
  const money = (v: number) => formatCurrency(v, currency);
  const n = (v: { toNumber(): number }) => Number(v.toNumber().toFixed(2));
  const salesValue = n(sum(approved.map(netTotal)));
  const stillDue = n(sum([...dues.values()].filter((d) => d.gt(0))));
  const received = Number((salesValue - stillDue).toFixed(2));
  const owing = [...dues.values()].filter((d) => d.gt(0)).length;
  const pendingTotal = n(sum(pending.map((r) => r.total)));

  const filters = [
    p.from || p.to ? `${p.from ? formatDate(p.from) : "Start"} to ${p.to ? formatDate(p.to) : "today"}` : "All dates",
    p.status ? STATUS[p.status].label : null,
    type ? (type === "retail" ? "Retail" : "Shop") : null,
    customer ? `Customer: ${customer.name}` : null,
    p.q ? `Search: "${p.q}"` : null,
  ].filter(Boolean) as string[];
  const subtitle = filters.join("  |  ");
  const title = "Sales & Invoices";
  const empty = "No sales match these filters.";
  const cards = [
    { label: "Sales value", value: salesValue, money: true },
    { label: "Approved invoices", value: String(approved.length) },
    { label: "Received", value: received, money: true },
    { label: "Still due", value: stillDue, money: true },
  ];
  const totals = [
    { label: "Sales value", value: salesValue, strong: true },
    { label: "Received", value: received },
    { label: `Still due${owing ? ` (${owing} invoice${owing === 1 ? "" : "s"})` : ""}`, value: stillDue },
    ...(pending.length ? [{ label: `Waiting for approval (${pending.length})`, value: pendingTotal }] : []),
  ];
  const data = rows.map((r) => {
    // What the customer kept: returned pieces come off.
    const kept = r.items.map((i) => ({ ...i, quantity: Decimal.max(i.quantity.minus(returnedQty.get(i.id) ?? ZERO), ZERO) }));
    const pieces = sum(kept.map((i) => i.quantity)).toNumber();
    const sqft = sum(kept.filter((i) => i.priceBasis === "SQFT").map((i) => sqftOf(i.quantity, i.unitsPerBox, i.sqftPerBox)))
      .toDecimalPlaces(2)
      .toNumber();
    const due = r.status === "APPROVED" ? (dues.get(r.id) ?? ZERO) : null;
    const dueN = due && due.gt(0) ? n(due) : 0;
    return {
      date: formatDate(r.entryDate),
      invoice: r.invoiceNo ?? "Draft",
      customer: buyerLabel(r),
      qty: `${sqft > 0 ? `${sqft.toLocaleString("en-US")} sq ft / ` : ""}${pieces.toLocaleString("en-US")} pcs`,
      // PDF has less room: sq ft when the sale is priced by area, else pieces.
      qtyShort: sqft > 0 ? `${sqft.toLocaleString("en-US")} sq ft` : `${pieces.toLocaleString("en-US")} pcs`,
      by: r.createdBy.name,
      status: STATUS[r.status],
      total: n(netTotal(r)),
      due: dueN,
      dueText: due === null ? "-" : dueN > 0 ? money(dueN) : "Paid",
    };
  });

  const file = asPdf
    ? buildBrandedPdf({
        business,
        title,
        subtitle,
        generated,
        cards: cards.map((c) => ({ label: c.label, value: c.money ? money(c.value) : String(c.value) })),
        section: "Invoices",
        columns: [
          { label: "Date", weight: 70 },
          { label: "Invoice", weight: 100, bold: true },
          { label: "Customer", weight: 96 },
          { label: "Quantity", weight: 64, muted: true },
          { label: "Status", weight: 68 },
          { label: "Total", weight: 90, align: "right" },
          { label: "Due", weight: 80, align: "right" },
        ],
        rows: data.map((r) => ({
          cells: [r.date, r.invoice, r.customer, r.qtyShort, r.status.label, money(r.total), r.dueText],
          tag: { col: 4, tone: r.status.tone },
          amountTone: r.status.tone === "green" ? "ink" : "slate",
        })),
        empty,
        totals: totals.map((t) => ({ ...t, value: money(t.value) })),
      })
    : buildBrandedXlsx({
        business,
        title,
        subtitle,
        generated,
        sheetName: "Sales",
        section: "Invoices",
        cards: cards.map(({ label, value }) => ({ label, value })),
        columns: [
          { label: "Date", width: 14, kind: "muted" },
          { label: "Invoice", width: 19, kind: "bold" },
          { label: "Customer", width: 26 },
          { label: "Quantity", width: 24, kind: "muted" },
          { label: "By", width: 18, kind: "muted" },
          { label: "Status", width: 14 },
          { label: `Total (${currency})`, width: 17, kind: "money" },
          { label: `Due (${currency})`, width: 16, kind: "money" },
        ],
        rows: data.map((r) => ({
          cells: [r.date, r.invoice, r.customer, r.qty, r.by, r.status.label, r.total, r.status.label === "Approved" ? r.due : null],
          tag: { col: 5, tone: r.status.tone },
          amountTone: r.status.tone === "green" ? "ink" : "slate",
        })),
        empty,
        totals,
      });

  await prisma.auditLog.create({
    data: {
      userId: session.user.id,
      action: "REPORT_EXPORTED",
      entity: "Report",
      entityId: "sales",
      after: { format: asPdf ? "pdf" : "xlsx", filters: subtitle },
      ip: await getRequestIp(),
    },
  });
  return new NextResponse(Buffer.from(file), {
    headers: {
      "Content-Type": asPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="spc-sales-${p.from ?? "all"}${p.to ? `_${p.to}` : ""}.${asPdf ? "pdf" : "xlsx"}"`,
      "Cache-Control": "no-store",
    },
  });
}
