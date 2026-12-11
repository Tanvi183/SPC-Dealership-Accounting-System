import { NextResponse, type NextRequest } from "next/server";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError, hasPermission } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { formatLowStockLevel } from "@/lib/ledger";
import { describeAttributes } from "@/lib/stock-lookup";
import { todayKey } from "@/lib/entries/list-query";
import { STOCK_FILTER_LABEL, STOCK_STATUS_LABEL, loadStockList, readStockFilters, type StockStatus } from "@/lib/stock-list";
import { piecesToSqft } from "@/components/sqft-badge";
import { buildBrandedPdf, type Tone } from "@/lib/export/branded-pdf";
import { buildBrandedXlsx } from "@/lib/export/branded-xlsx";

export const dynamic = "force-dynamic";

const STATUS_TONE: Record<StockStatus, Tone> = {
  IN_STOCK: "green",
  LOW: "amber",
  OUT: "red",
  INACTIVE: "slate",
  FIX_UNITS: "red",
};

const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/**
 * GET /api/stock/export[?format=pdf] with the Current Stock page's filters (q, filter, categoryId)
 * → every matching product's stock, as .xlsx or .pdf. Stock values (cost) are only included for
 * roles with cost access, as on the page.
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
  const f = readStockFilters(sp);
  const cost = hasPermission(session.user.role, "catalog:view_cost");

  const [{ rows, totals }, currency, today, setting, category] = await Promise.all([
    loadStockList(f),
    getCurrency(),
    todayKey(),
    prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } }),
    f.categoryId ? prisma.category.findUnique({ where: { id: f.categoryId }, select: { name: true } }) : null,
  ]);

  const business = setting?.businessName ?? "STONEXT";
  const generated = formatDate(today);
  const money = (v: number) => formatCurrency(v, currency);
  const n2 = (v: { toNumber(): number }) => Number(v.toNumber().toFixed(2));

  const filters = [
    `Stock as of ${generated}`,
    f.filter ? STOCK_FILTER_LABEL[f.filter] : null,
    category ? `Category: ${category.name}` : null,
    f.q ? `Search: "${f.q}"` : null,
  ].filter(Boolean) as string[];
  const subtitle = filters.join("  |  ");
  const title = "Current Stock";
  const empty = "No products match these filters.";

  const cards: Array<{ label: string; value: number | string }> = [
    { label: "Products listed", value: String(rows.length) },
    { label: "Sellable pieces", value: `${num(totals.pieces.toNumber())} pcs` },
    ...(totals.hasSqft ? [{ label: "Sellable sq ft", value: `${num(totals.sqft)} sq ft` }] : []),
    { label: "Low stock", value: String(totals.lowCount) },
    ...(cost
      ? [
          { label: "Sellable value", value: n2(totals.sellValue) },
          { label: "Damaged value", value: n2(totals.dmgValue) },
        ]
      : []),
  ];
  const totalsRows = cost
    ? [
        { label: "Sellable stock value", value: n2(totals.sellValue), strong: true },
        ...(totals.dmgValue.gt(0) ? [{ label: "Damaged stock value", value: n2(totals.dmgValue) }] : []),
      ]
    : [];

  const data = rows.map((r) => {
    const sellPcs = r.sellQty.toNumber();
    const dmgPcs = r.dmgQty.toNumber();
    const sellSqft = r.sqftSize ? Number(piecesToSqft(sellPcs, r.sqftSize).toFixed(2)) : null;
    const dmgSqft = r.sqftSize && dmgPcs ? Number(piecesToSqft(dmgPcs, r.sqftSize).toFixed(2)) : null;
    const details = describeAttributes(r.attributes);
    return {
      sku: r.sku,
      product: r.product.name,
      category: r.product.category.name,
      details,
      productLine: `${r.product.name}${details ? ` (${details})` : ""}`,
      sellPcs,
      sellSqft,
      sellable: `${num(sellPcs)} pcs${sellSqft !== null ? ` / ${num(sellSqft)} sq ft` : ""}`,
      dmgPcs,
      damaged: dmgPcs ? `${num(dmgPcs)} pcs${dmgSqft !== null ? ` / ${num(dmgSqft)} sq ft` : ""}` : "-",
      low: formatLowStockLevel(r),
      status: statusOf(r.status),
      value: n2(r.sellValue),
      dmgValue: n2(r.dmgValue),
    };
  });

  const file = asPdf
    ? buildBrandedPdf({
        business,
        title,
        // The PDF is just the product list: no summary cards, and only the filters if any are set
        // (the date is already in the header).
        subtitle: filters.slice(1).join("  |  ") || undefined,
        generated,
        cards: [],
        section: "Products",
        columns: cost
          ? [
              { label: "SKU", weight: 78, bold: true },
              { label: "Product", weight: 128 },
              { label: "Sellable", weight: 104, align: "right" },
              { label: "Damaged", weight: 52, align: "right", muted: true },
              { label: "Status", weight: 58 },
              { label: "Value", weight: 84, align: "right" },
            ]
          : [
              { label: "SKU", weight: 80, bold: true },
              { label: "Product", weight: 132 },
              { label: "Sellable", weight: 108, align: "right" },
              { label: "Damaged", weight: 56, align: "right", muted: true },
              { label: "Low level", weight: 64, align: "right", muted: true },
              { label: "Status", weight: 60 },
            ],
        rows: data.map((r) => ({
          cells: cost
            ? [r.sku, r.productLine, r.sellable, r.dmgPcs ? num(r.dmgPcs) : "-", r.status.label, money(r.value)]
            : [r.sku, r.productLine, r.sellable, r.dmgPcs ? num(r.dmgPcs) : "-", r.low, r.status.label],
          tag: { col: cost ? 4 : 5, tone: r.status.tone },
          amountTone: "ink" as Tone,
        })),
        empty,
        totals: totalsRows.map((t) => ({ ...t, value: money(t.value) })),
      })
    : buildBrandedXlsx({
        business,
        title,
        subtitle,
        generated,
        sheetName: "Stock",
        section: "Products",
        cards,
        columns: [
          { label: "SKU", width: 16, kind: "bold" },
          { label: "Product", width: 26 },
          { label: "Category", width: 18, kind: "muted" },
          { label: "Details", width: 16, kind: "muted" },
          { label: "Sellable (pcs)", width: 14 },
          { label: "Sellable (sq ft)", width: 15 },
          { label: "Damaged (pcs)", width: 14 },
          { label: "Low stock alert", width: 16, kind: "muted" },
          { label: "Status", width: 13 },
          ...(cost
            ? [
                { label: `Value (${currency})`, width: 17, kind: "money" as const },
                { label: `Damaged value (${currency})`, width: 23, kind: "money" as const },
              ]
            : []),
        ],
        rows: data.map((r) => ({
          cells: [r.sku, r.product, r.category, r.details, r.sellPcs, r.sellSqft, r.dmgPcs || null, r.low, r.status.label, ...(cost ? [r.value, r.dmgValue || null] : [])],
          tag: { col: 8, tone: r.status.tone },
          amountTone: "ink" as Tone,
        })),
        empty,
        totals: totalsRows,
      });

  await prisma.auditLog.create({
    data: {
      userId: session.user.id,
      action: "REPORT_EXPORTED",
      entity: "Report",
      entityId: "stock",
      after: { format: asPdf ? "pdf" : "xlsx", filters: subtitle },
      ip: await getRequestIp(),
    },
  });
  return new NextResponse(Buffer.from(file), {
    headers: {
      "Content-Type": asPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="spc-stock-${today}.${asPdf ? "pdf" : "xlsx"}"`,
      "Cache-Control": "no-store",
    },
  });
}

function statusOf(s: StockStatus): { label: string; tone: Tone } {
  return { label: STOCK_STATUS_LABEL[s], tone: STATUS_TONE[s] };
}
