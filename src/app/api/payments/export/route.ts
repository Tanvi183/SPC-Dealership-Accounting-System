import { NextResponse, type NextRequest } from "next/server";
import type { EntryStatus, Prisma } from "@prisma/client";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError, hasPermission } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { sum } from "@/lib/money";
import { visibleEntriesWhere, visiblePaymentsWhere } from "@/lib/entries/access";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { entryDateWhere, readListParams, todayKey } from "@/lib/entries/list-query";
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

type Dir = "CUSTOMER_IN" | "SUPPLIER_OUT";

/**
 * GET /api/payments/export[?format=pdf] with the Payments page's filters (status, q, type, from,
 * to) → the payments the viewer can see on that page, as .xlsx or .pdf. Money-out totals are only
 * shown to roles with cost access, as on the page.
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
  const type: Dir | undefined = p.raw.type === "CUSTOMER_IN" || p.raw.type === "SUPPLIER_OUT" ? p.raw.type : undefined;
  const viewer = { id: session.user.id, role: session.user.role };
  const cost = hasPermission(session.user.role, "catalog:view_cost");

  const where: Prisma.PaymentWhereInput = {
    AND: [visibleEntriesWhere(viewer), visiblePaymentsWhere(viewer)],
    ...(type ? { type } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q
      ? {
          OR: [
            { reference: { contains: p.q, mode: "insensitive" } },
            { customer: { name: { contains: p.q, mode: "insensitive" } } },
            { supplier: { name: { contains: p.q, mode: "insensitive" } } },
            { sale: { invoiceNo: { contains: p.q, mode: "insensitive" } } },
          ],
        }
      : {}),
    ...(p.status ? { status: p.status } : {}),
  };

  const [rows, suppliers, currency, today, setting] = await Promise.all([
    prisma.payment.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: 5000,
      include: {
        customer: { select: { name: true } },
        supplier: { select: { name: true } },
        sale: { select: { invoiceNo: true } },
        createdBy: { select: { name: true } },
      },
    }),
    prisma.supplier.count({ where: { deletedAt: null } }),
    getCurrency(),
    todayKey(),
    prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } }),
  ]);

  const business = setting?.businessName ?? "STONEXT";
  const generated = formatDate(today);
  const money = (v: number) => formatCurrency(v, currency);
  const n = (v: { toNumber(): number }) => Number(v.toNumber().toFixed(2));
  const one = suppliers <= 1;
  const outLabel = one ? "Paid to company" : "Paid to suppliers";

  const approved = rows.filter((r) => r.status === "APPROVED");
  const ins = approved.filter((r) => r.type === "CUSTOMER_IN");
  const outs = approved.filter((r) => r.type === "SUPPLIER_OUT");
  const pending = rows.filter((r) => r.status === "PENDING");
  const received = n(sum(ins.map((r) => r.amount)));
  const paid = n(sum(outs.map((r) => r.amount)));
  const net = Number((received - paid).toFixed(2));
  const pendingIn = n(sum(pending.filter((r) => r.type === "CUSTOMER_IN").map((r) => r.amount)));
  const count = (k: number) => `${k} payment${k === 1 ? "" : "s"}`;

  const filters = [
    p.from || p.to ? `${p.from ? formatDate(p.from) : "Start"} to ${p.to ? formatDate(p.to) : "today"}` : "All dates",
    type ? (type === "CUSTOMER_IN" ? "Money in" : "Money out") : null,
    p.status ? STATUS[p.status].label : null,
    p.q ? `Search: "${p.q}"` : null,
  ].filter(Boolean) as string[];
  const subtitle = filters.join("  |  ");
  const title = "Payments";
  const empty = "No payments match these filters.";

  const cards: Array<{ label: string; value: number | string }> = cost
    ? [
        { label: "Received", value: received },
        { label: outLabel, value: paid },
        { label: "Net cash flow", value: net },
        { label: "Waiting for approval", value: String(pending.length) },
      ]
    : [
        { label: "Received from customers", value: received },
        { label: "Approved payments", value: String(ins.length) },
        { label: "Waiting for approval", value: String(pending.length) },
      ];
  const totals = cost
    ? [
        { label: `Received (${count(ins.length)})`, value: received },
        { label: `${outLabel} (${count(outs.length)})`, value: paid },
        { label: "Net cash flow", value: net, strong: true },
      ]
    : [
        { label: `Received (${count(ins.length)})`, value: received, strong: true },
        ...(pending.length && pendingIn ? [{ label: "Received, waiting for approval", value: pendingIn }] : []),
      ];

  const data = rows.map((r) => {
    const isIn = r.type === "CUSTOMER_IN";
    const live = r.status === "APPROVED" || r.status === "PENDING";
    const party = r.customer?.name ?? r.supplier?.name ?? "-";
    const base = r.sale ? (r.sale.invoiceNo ?? "Invoice") : isIn ? "General" : "Account";
    const forWhat = r.discount.gt(0) ? `${base} + ${money(n(r.discount))} discount` : base;
    const amount = n(r.amount);
    return {
      date: formatDate(r.entryDate),
      party,
      dir: isIn ? "In" : "Out",
      dirLong: isIn ? "Received from customer" : one ? "Paid to company" : "Paid to supplier",
      forWhat,
      note: [r.note, r.discount.gt(0) ? `Discount ${money(n(r.discount))}: ${r.discountReason ?? ""}` : ""].filter(Boolean).join(" | "),
      method: PAYMENT_METHOD_LABEL[r.method],
      reference: r.reference ?? "",
      by: r.createdBy.name,
      status: STATUS[r.status],
      amount: isIn ? amount : -amount,
      amountText: `${isIn ? "+" : "-"} ${money(amount)}`,
      tone: (!live ? "slate" : isIn ? "green" : "ink") as Tone,
    };
  });

  const file = asPdf
    ? buildBrandedPdf({
        business,
        title,
        subtitle,
        generated,
        cards: cards.map((c) => ({ label: c.label, value: typeof c.value === "number" ? money(c.value) : c.value })),
        section: "Payments",
        columns: [
          { label: "Date", weight: 70 },
          { label: "From / to", weight: 128, bold: true },
          { label: "For", weight: 92, muted: true },
          { label: "Method", weight: 74 },
          { label: "Status", weight: 66 },
          { label: "Amount", weight: 88, align: "right" },
        ],
        rows: data.map((r) => ({
          cells: [r.date, r.party, r.forWhat, r.method, r.status.label, r.amountText],
          tag: { col: 4, tone: r.status.tone },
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
        sheetName: "Payments",
        section: "Payments",
        cards,
        columns: [
          { label: "Date", width: 14, kind: "muted" },
          { label: "From / to", width: 28, kind: "bold" },
          { label: "Type", width: 22, kind: "muted" },
          { label: "For", width: 18 },
          { label: "Note", width: 30, kind: "muted" },
          { label: "Method", width: 16 },
          { label: "Reference", width: 16, kind: "muted" },
          { label: "By", width: 18, kind: "muted" },
          { label: "Status", width: 14 },
          { label: `Amount (${currency})`, width: 18, kind: "money" },
        ],
        rows: data.map((r) => ({
          cells: [r.date, r.party, r.dirLong, r.forWhat, r.note, r.method, r.reference, r.by, r.status.label, r.amount],
          tag: { col: 8, tone: r.status.tone },
          amountTone: r.amount < 0 && r.tone !== "slate" ? "red" : r.tone,
        })),
        empty,
        totals,
      });

  await prisma.auditLog.create({
    data: {
      userId: session.user.id,
      action: "REPORT_EXPORTED",
      entity: "Report",
      entityId: "payments",
      after: { format: asPdf ? "pdf" : "xlsx", filters: subtitle },
      ip: await getRequestIp(),
    },
  });
  return new NextResponse(Buffer.from(file), {
    headers: {
      "Content-Type": asPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="spc-payments-${p.from ?? "all"}${p.to ? `_${p.to}` : ""}.${asPdf ? "pdf" : "xlsx"}"`,
      "Cache-Control": "no-store",
    },
  });
}
