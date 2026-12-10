import { NextResponse, type NextRequest } from "next/server";
import type { EntryStatus, Prisma } from "@prisma/client";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError, hasPermission } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO, type Decimal } from "@/lib/money";
import { visibleEntriesWhere } from "@/lib/entries/access";
import { hasSqftSize, sqftOf } from "@/lib/entries/lines";
import { describeAdjustment } from "@/lib/adjustment-scenarios";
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
const TYPES: Record<string, string> = { adjustment: "Adjustments", opening: "Opening stock" };

type Item = { quantity: Decimal; unitsPerBox: Decimal; unitCost: Decimal | null; bucket: "SELLABLE" | "DAMAGED"; variant: { sqftPerBox: Decimal } };

/** Pieces and sq ft added and removed, and the value moved once costed (as on the page). */
function tally(items: Item[]) {
  const t = { addPcs: ZERO, removePcs: ZERO, addSqft: ZERO, removeSqft: ZERO, value: ZERO, costed: true };
  for (const i of items) {
    const sqft = hasSqftSize(i.unitsPerBox, i.variant.sqftPerBox) ? sqftOf(i.quantity.abs(), i.unitsPerBox, i.variant.sqftPerBox) : ZERO;
    if (i.quantity.isNegative()) {
      t.removePcs = t.removePcs.plus(i.quantity.abs());
      t.removeSqft = t.removeSqft.plus(sqft);
    } else {
      t.addPcs = t.addPcs.plus(i.quantity);
      t.addSqft = t.addSqft.plus(sqft);
    }
    if (i.unitCost) t.value = t.value.plus(i.unitCost.times(i.quantity));
    else t.costed = false;
  }
  return t;
}

const num = (x: Decimal) => x.toNumber().toLocaleString("en-US", { maximumFractionDigits: 2 });
const withSqft = (pcs: Decimal, sqft: Decimal) => `${num(pcs)} pcs${sqft.gt(0) ? ` / ${num(sqft)} sq ft` : ""}`;

/**
 * GET /api/stock-adjustments/export[?format=pdf] with the Stock Adjustments page's filters
 * (status, q, type, from, to) → the adjustments the viewer can see, as .xlsx or .pdf. Values (cost)
 * are only included for roles with cost access, as on the page.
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
  const type = p.raw.type && TYPES[p.raw.type] ? p.raw.type : undefined;
  const viewer = { id: session.user.id, role: session.user.role };
  const cost = hasPermission(session.user.role, "catalog:view_cost");

  const where: Prisma.StockAdjustmentWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(type ? { isOpening: type === "opening" } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q ? { OR: [{ documentNo: { contains: p.q, mode: "insensitive" } }, { reason: { contains: p.q, mode: "insensitive" } }] } : {}),
    ...(p.status ? { status: p.status } : {}),
  };

  const [rows, currency, today, setting] = await Promise.all([
    prisma.stockAdjustment.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: 5000,
      include: {
        createdBy: { select: { name: true } },
        items: {
          select: {
            variantId: true,
            quantity: true,
            unitsPerBox: true,
            unitCost: true,
            bucket: true,
            variant: { select: { sku: true, sqftPerBox: true } },
          },
        },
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

  // Same rules as the page's tiles: approved entries only; opening stock on its own; sellable
  // stock only for added/removed (the Damaged half of a "move to damaged" is not stock found).
  const approved = rows.filter((r) => r.status === "APPROVED");
  const normalItems = approved.filter((r) => !r.isOpening).flatMap((r) => r.items);
  const sellable = tally(normalItems.filter((i) => i.bucket === "SELLABLE"));
  const normal = tally(normalItems);
  const opening = tally(approved.filter((r) => r.isOpening).flatMap((r) => r.items));
  const hasOpening = approved.some((r) => r.isOpening);
  const pending = rows.filter((r) => r.status === "PENDING").length;
  const profit = n(normal.value);

  const filters = [
    p.from || p.to ? `${p.from ? formatDate(p.from) : "Start"} to ${p.to ? formatDate(p.to) : "today"}` : "All dates",
    type ? TYPES[type] : null,
    p.status ? STATUS[p.status].label : null,
    p.q ? `Search: "${p.q}"` : null,
  ].filter(Boolean) as string[];
  const subtitle = filters.join("  |  ");
  const title = "Stock Adjustments";
  const empty = "No adjustments match these filters.";

  const cards: Array<{ label: string; value: number | string }> = [
    { label: "Sellable removed", value: withSqft(sellable.removePcs, sellable.removeSqft) },
    { label: "Sellable added", value: withSqft(sellable.addPcs, sellable.addSqft) },
    ...(cost ? [{ label: profit < 0 ? "Loss in profit" : "Gain in profit", value: Math.abs(profit) }] : []),
    { label: "Waiting for approval", value: String(pending) },
  ];
  const totals = cost
    ? [
        { label: profit < 0 ? "Loss in profit (adjustments)" : "Gain in profit (adjustments)", value: Math.abs(profit), strong: true },
        ...(hasOpening ? [{ label: "Opening stock value (not in profit)", value: n(opening.value) }] : []),
      ]
    : [];

  const data = rows.map((r) => {
    const t = tally(r.items);
    const live = r.status === "APPROVED" || r.status === "PENDING";
    const products = new Set(r.items.map((i) => i.variantId)).size;
    const valueKnown = cost && t.costed;
    const value = n(t.value);
    const changeShort = [t.addPcs.gt(0) ? `+${num(t.addPcs)}` : null, t.removePcs.gt(0) ? `-${num(t.removePcs)}` : null].filter(Boolean).join(" / ") + " pcs";
    return {
      date: formatDate(r.entryDate),
      doc: r.documentNo ?? "Draft",
      kind: describeAdjustment(r.items, r.isOpening) ?? "Adjustment",
      reason: r.reason,
      note: r.note ?? "",
      products: r.items.map((i) => i.variant.sku).filter((s, i, a) => a.indexOf(s) === i).join(", ") || `${products}`,
      changeShort,
      added: t.addPcs.gt(0) ? withSqft(t.addPcs, t.addSqft) : "",
      removed: t.removePcs.gt(0) ? withSqft(t.removePcs, t.removeSqft) : "",
      by: r.createdBy.name,
      status: STATUS[r.status],
      value: valueKnown ? value : null,
      valueText: !valueKnown ? (r.status === "PENDING" ? "on approval" : "-") : `${value < 0 ? "-" : value > 0 && !r.isOpening ? "+" : ""}${money(Math.abs(value))}`,
      tone: (!live || !valueKnown ? "slate" : r.isOpening ? "ink" : value < 0 ? "red" : value > 0 ? "green" : "ink") as Tone,
    };
  });

  const file = asPdf
    ? buildBrandedPdf({
        business,
        title,
        subtitle,
        generated,
        cards: cards.map((c) => ({ label: c.label, value: typeof c.value === "number" ? money(c.value) : c.value })),
        section: "Adjustments",
        columns: cost
          ? [
              { label: "Date", weight: 70 },
              { label: "Adjustment", weight: 98, bold: true },
              { label: "Reason", weight: 148 },
              { label: "Change", weight: 68, muted: true },
              { label: "Status", weight: 66 },
              { label: "Value", weight: 78, align: "right" },
            ]
          : [
              { label: "Date", weight: 72 },
              { label: "Adjustment", weight: 100, bold: true },
              { label: "Reason", weight: 150 },
              { label: "Change", weight: 80, muted: true },
              { label: "Status", weight: 68 },
              { label: "Entered by", weight: 90, muted: true },
            ],
        rows: data.map((r) => ({
          cells: cost
            ? [r.date, r.doc, r.reason, r.changeShort, r.status.label, r.valueText]
            : [r.date, r.doc, r.reason, r.changeShort, r.status.label, r.by],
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
        sheetName: "Adjustments",
        section: "Adjustments",
        cards,
        columns: [
          { label: "Date", width: 14, kind: "muted" },
          { label: "Adjustment", width: 19, kind: "bold" },
          { label: "Type", width: 20 },
          { label: "Reason", width: 30 },
          { label: "Note", width: 24, kind: "muted" },
          { label: "Products", width: 22, kind: "muted" },
          { label: "Added", width: 20 },
          { label: "Removed", width: 20 },
          { label: "By", width: 18, kind: "muted" },
          { label: "Status", width: 14 },
          ...(cost ? [{ label: `Value (${currency})`, width: 17, kind: "money" as const }] : []),
        ],
        rows: data.map((r) => ({
          cells: [r.date, r.doc, r.kind, r.reason, r.note, r.products, r.added, r.removed, r.by, r.status.label, ...(cost ? [r.value] : [])],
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
      entityId: "stock-adjustments",
      after: { format: asPdf ? "pdf" : "xlsx", filters: subtitle },
      ip: await getRequestIp(),
    },
  });
  return new NextResponse(Buffer.from(file), {
    headers: {
      "Content-Type": asPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="spc-adjustments-${p.from ?? "all"}${p.to ? `_${p.to}` : ""}.${asPdf ? "pdf" : "xlsx"}"`,
      "Cache-Control": "no-store",
    },
  });
}
