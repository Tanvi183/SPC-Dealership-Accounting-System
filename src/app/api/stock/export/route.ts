import { NextResponse, type NextRequest } from "next/server";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { formatDate } from "@/lib/format";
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
 * → every matching product's stock, as .xlsx or .pdf. Quantities only: no stock values (cost) in
 * either file.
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

  const [{ rows, totals }, today, setting, category] = await Promise.all([
    loadStockList(f),
    todayKey(),
    prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } }),
    f.categoryId ? prisma.category.findUnique({ where: { id: f.categoryId }, select: { name: true } }) : null,
  ]);

  const business = setting?.businessName ?? "STONEXT";
  const generated = formatDate(today);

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
  ];
  // Quantities only, in both files: stock values stay on the page for roles that see costs.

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
    };
  });

  // Excel: quantities as real numbers (right-aligned, 1,190), pieces whole unless any has decimals.
  const pcsKind = data.some((r) => !Number.isInteger(r.sellPcs) || !Number.isInteger(r.dmgPcs)) ? ("decimal" as const) : ("int" as const);
  const sum = (xs: Array<number | null>) => Number(xs.reduce<number>((a, x) => a + (x ?? 0), 0).toFixed(2));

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
        // Quantities only: stock values stay in the Excel file and on the page.
        columns: [
              { label: "SKU", weight: 80, bold: true },
              { label: "Product", weight: 132 },
              { label: "Sellable", weight: 108, align: "right" },
              { label: "Damaged", weight: 56, align: "right", muted: true },
              { label: "Low level", weight: 64, align: "right", muted: true },
              { label: "Status", weight: 60 },
        ],
        rows: data.map((r) => ({
          cells: [r.sku, r.productLine, r.sellable, r.dmgPcs ? num(r.dmgPcs) : "-", r.low, r.status.label],
          tag: { col: 5, tone: r.status.tone },
          amountTone: "ink" as Tone,
        })),
        empty,
        totals: [],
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
          { label: "Sellable (pcs)", width: 15, kind: pcsKind },
          { label: "Sellable (sq ft)", width: 16, kind: "decimal" },
          { label: "Damaged (pcs)", width: 15, kind: pcsKind },
          { label: "Low stock alert", width: 16, kind: "muted" },
          { label: "Status", width: 13 },
        ],
        rows: data.map((r) => ({
          cells: [r.sku, r.product, r.category, r.details, r.sellPcs, r.sellSqft, r.dmgPcs, r.low, r.status.label],
          tag: { col: 8, tone: r.status.tone },
          amountTone: "ink" as Tone,
        })),
        empty,
        totals: [],
        totalsRow: [
          "Total",
          `${data.length} ${data.length === 1 ? "product" : "products"}`,
          null,
          null,
          sum(data.map((r) => r.sellPcs)),
          totals.hasSqft ? sum(data.map((r) => r.sellSqft)) : null,
          sum(data.map((r) => r.dmgPcs)),
          null,
          null,
        ],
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
