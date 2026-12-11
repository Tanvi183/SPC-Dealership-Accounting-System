import { NextResponse, type NextRequest } from "next/server";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError, hasPermission } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { readListParams, todayKey } from "@/lib/entries/list-query";
import { DISCOUNT_KIND_LABEL, loadDiscounts, readDiscountShow, type DiscountKind } from "@/lib/discounts";
import { buildBrandedPdf, type Tone } from "@/lib/export/branded-pdf";
import { buildBrandedXlsx } from "@/lib/export/branded-xlsx";

export const dynamic = "force-dynamic";

const TONE: Record<DiscountKind, Tone> = { INVOICE: "indigo", PAYMENT: "amber", RECEIVED: "green" };
// Short kind names for the narrow PDF column.
const KIND_SHORT: Record<DiscountKind, string> = { INVOICE: "Invoice", PAYMENT: "Payment", RECEIVED: "Company" };
const SHOW_LABEL = { all: null, given: "Given to customers", received: "Received from company" } as const;

/**
 * GET /api/discounts/export[?format=pdf] with the Discounts page's filters (show, q, from, to) →
 * the same discounts as .xlsx or .pdf. Company discounts only for roles that see purchase prices.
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
  const canCost = hasPermission(session.user.role, "catalog:view_cost");
  const show = readDiscountShow(p.raw.show, canCost);

  const [currency, today, setting] = await Promise.all([
    getCurrency(),
    todayKey(),
    prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } }),
  ]);
  const { rows, totals } = await loadDiscounts({ p, canCost, show, currency });

  const business = setting?.businessName ?? "STONEXT";
  const money = (v: number) => formatCurrency(v, currency);
  const n = (v: { toNumber(): number }) => Number(v.toNumber().toFixed(2));
  const count = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;

  const subtitle = [
    p.from || p.to ? `${p.from ? formatDate(p.from) : "Start"} to ${p.to ? formatDate(p.to) : "today"}` : "All dates",
    SHOW_LABEL[show],
    p.q ? `Search: "${p.q}"` : null,
  ]
    .filter(Boolean)
    .join("  |  ");
  const title = "Discounts";
  const empty = "No discounts match these filters.";
  const wantGiven = show !== "received";
  const wantReceived = canCost && show !== "given";

  const cards: Array<{ label: string; value: number }> = [
    ...(wantGiven
      ? [
          { label: "Total given", value: n(totals.given) },
          { label: "On invoices", value: n(totals.onInvoices) },
          { label: "When customers paid", value: n(totals.onPayments) },
        ]
      : []),
    ...(wantReceived ? [{ label: "Received from company", value: n(totals.received) }] : []),
  ];
  const sums = [
    ...(wantGiven
      ? [
          { label: `Given to customers (${count(totals.givenCount, "discount")})`, value: n(totals.given), strong: true },
          { label: `On invoices (${count(totals.invoiceCount, "invoice")})`, value: n(totals.onInvoices) },
          { label: `When customers paid (${count(totals.paymentCount, "payment")})`, value: n(totals.onPayments) },
        ]
      : []),
    ...(wantReceived ? [{ label: `Received from company (${count(totals.receivedCount, "delivery")})`, value: n(totals.received), strong: true }] : []),
  ];

  // Given discounts are money we let go (−); the company's are money we kept (+).
  const data = rows.map((r) => ({
    date: formatDate(r.date),
    doc: r.docNo ?? "General payment",
    party: r.party,
    kind: DISCOUNT_KIND_LABEL[r.kind],
    kindShort: KIND_SHORT[r.kind],
    tone: TONE[r.kind],
    detail: r.detail,
    sign: r.kind === "RECEIVED" ? 1 : -1,
    value: n(r.discount),
  }));

  const file = asPdf
    ? buildBrandedPdf({
        business,
        title,
        subtitle,
        generated: formatDate(today),
        cards: cards.map((c) => ({ label: c.label === "Received from company" ? "From company" : c.label, value: money(c.value) })),
        section: "Discounts",
        columns: [
          { label: "Date", weight: 74 },
          { label: "Invoice / GRN", weight: 112, bold: true },
          { label: canCost ? "Name" : "Customer", weight: 108 },
          { label: "Kind", weight: 64 },
          { label: "Details", weight: 114, muted: true },
          { label: "Discount", weight: 84, align: "right" },
        ],
        rows: data.map((r) => ({
          cells: [r.date, r.doc, r.party, r.kindShort, r.detail.split(" · ")[0]!, `${r.sign > 0 ? "+" : "−"} ${money(r.value)}`],
          tag: { col: 3, tone: r.tone },
          amountTone: r.sign > 0 ? "green" : "amber",
        })),
        empty,
        totals: sums.map((t) => ({ ...t, value: money(t.value) })),
      })
    : buildBrandedXlsx({
        business,
        title,
        subtitle,
        generated: formatDate(today),
        sheetName: "Discounts",
        section: "Discounts",
        cards,
        columns: [
          { label: "Date", width: 14, kind: "muted" },
          { label: "Invoice / GRN", width: 20, kind: "bold" },
          { label: canCost ? "Customer / company" : "Customer", width: 28 },
          { label: "Kind", width: 16 },
          { label: "Details", width: 44, kind: "muted" },
          { label: `Given (${currency})`, width: 16, kind: "money" },
          { label: `Received (${currency})`, width: 16, kind: "money" },
        ],
        rows: data.map((r) => ({
          cells: [r.date, r.doc, r.party, r.kind, r.detail, r.sign < 0 ? r.value : null, r.sign > 0 ? r.value : null],
          tag: { col: 3, tone: r.tone },
          amountTone: r.sign > 0 ? "green" : "amber",
        })),
        empty,
        totals: sums,
      });

  await prisma.auditLog.create({
    data: {
      userId: session.user.id,
      action: "REPORT_EXPORTED",
      entity: "Report",
      entityId: "discounts",
      after: { format: asPdf ? "pdf" : "xlsx", filters: subtitle },
      ip: await getRequestIp(),
    },
  });
  return new NextResponse(Buffer.from(file), {
    headers: {
      "Content-Type": asPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="spc-discounts${show === "all" ? "" : `-${show}`}-${p.from ?? "all"}${p.to ? `_${p.to}` : ""}.${asPdf ? "pdf" : "xlsx"}"`,
      "Cache-Control": "no-store",
    },
  });
}
