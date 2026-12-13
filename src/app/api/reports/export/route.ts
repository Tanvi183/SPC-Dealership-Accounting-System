import { NextResponse, type NextRequest } from "next/server";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { buildReport, isReportKey, reportsFor, REPORTS, type ReportKey } from "@/lib/reports";
import { readReportRange } from "@/lib/report-range";
import { buildXlsx } from "@/lib/export/xlsx";
import { brandedSheet, type BrandedSheet } from "@/lib/export/branded-xlsx";
import { buildTablesPdf } from "@/lib/export/pdf";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { getCurrency } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** GET /api/reports/export?report=sales&period=month[&format=pdf] → .xlsx or .pdf (report=all → one sheet / section per report). */
export async function GET(req: NextRequest) {
  let session;
  try {
    // Live checks: a disabled user or a revoked session cannot export with a still-valid cookie.
    session = await requireAnyPermission(["reports:export_full", "reports:export_limited"]);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.message.startsWith("Authentication") ? 401 : 403 });
    }
    throw error;
  }
  const role = session.user.role;
  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const allowed = reportsFor(role);
  const requested = sp.report ?? "";
  const wanted: ReportKey[] | null =
    requested === "all" ? allowed : isReportKey(requested) && allowed.includes(requested) ? [requested] : null;
  if (!wanted || wanted.length === 0) return NextResponse.json({ error: "Unknown or forbidden report" }, { status: 403 });

  const range = await readReportRange(sp, "month");
  const tables = [];
  for (const key of wanted) tables.push(await buildReport(key, range.range, role));
  const asPdf = sp.format === "pdf";
  const file = asPdf ? await pdfFor(tables, range.label) : await xlsxFor(tables, range.label);
  await prisma.auditLog.create({
    data: {
      userId: session.user.id,
      action: "REPORT_EXPORTED",
      entity: "Report",
      entityId: wanted.join(","),
      after: { period: range.label, format: asPdf ? "pdf" : "xlsx" },
      ip: await getRequestIp(),
    },
  });
  const name = `spc-${requested === "all" ? "reports" : wanted[0]}-${range.from || "all"}${range.to ? `_${range.to}` : ""}.${asPdf ? "pdf" : "xlsx"}`;
  return new NextResponse(Buffer.from(file), {
    headers: {
      "Content-Type": asPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Excel stores a date as days since 30 Dec 1899. */
const excelDate = (day: string) => {
  const [y, m, dd] = day.split("-").map(Number);
  return Math.round((Date.UTC(y!, m! - 1, dd!) - Date.UTC(1899, 11, 30)) / 86400000);
};
/** Profit & loss lines that sum up the ones above them. */
const STRONG_PL = new Set(["Net sales", "Gross profit", "Net profit"]);
/** Statements, not lists: a row count means nothing there. */
const NO_COUNT = new Set<string>(["profit-loss", "cash"]);

/** Column width in characters: fits the header and the longest value, within sensible limits. */
function widthFor(label: string, kind: string, values: Array<string | number | null>): number {
  const longest = values.reduce<number>((m, v) => {
    if (v === null || v === undefined) return m;
    const len = typeof v === "number" ? Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 2 }).length + (kind === "money" ? 3 : 0) + (v < 0 ? 1 : 0) : String(v).length;
    return Math.max(m, len);
  }, 0);
  const min = kind === "text" ? 10 : 12;
  const max = kind === "text" ? 38 : 20;
  return Math.min(max, Math.max(min, label.length + 4, longest + 3));
}

/** Styled workbook: one branded sheet per report (letterhead, striped rows, total row). */
async function xlsxFor(tables: Awaited<ReturnType<typeof buildReport>>[], periodLabel: string): Promise<Uint8Array> {
  const setting = await prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } });
  const business = setting?.businessName ?? "STONEXT";
  const generated = formatDateTime(new Date());
  return buildXlsx(
    tables.map((t) => {
      const columns: BrandedSheet["columns"] = t.columns.map((col, i) => {
        const values = [...t.rows.map((r) => r[i] ?? null), t.totals?.[i] ?? null];
        const body = t.rows.map((r) => r[i]).filter((v) => v !== null && v !== undefined && v !== "");
        // Quantities: whole numbers unless any value has decimals (sq ft, boxes).
        const kind =
          col.kind === "money"
            ? "amount"
            : col.kind === "number"
              ? values.some((v) => typeof v === "number" && !Number.isInteger(v))
                ? "decimal"
                : "int"
              : body.length && body.every((v) => typeof v === "string" && ISO_DAY.test(v))
                ? "date"
                : "text";
        return { label: col.label, kind, width: kind === "date" ? 14 : widthFor(col.label, col.kind, values) };
      });
      const strong = t.key === "profit-loss" ? STRONG_PL : null;
      return brandedSheet({
        business,
        title: t.title,
        subtitle: `Period: ${periodLabel}  ·  Approved entries only`,
        generated,
        sheetName: REPORTS[t.key].title,
        cards: [],
        section: t.title,
        columns,
        rows: t.rows.map((r) => ({
          cells: r.map((v, i) => (columns[i]!.kind === "date" && typeof v === "string" ? excelDate(v) : v)),
          strong: strong?.has(String(r[0])) ?? false,
        })),
        showCount: !NO_COUNT.has(t.key),
        empty: "Nothing to show for this period.",
        totals: [],
        totalsRow: t.totals,
      });
    })
  );
}

async function pdfFor(tables: Awaited<ReturnType<typeof buildReport>>[], periodLabel: string): Promise<Uint8Array> {
  const [currency, setting] = await Promise.all([getCurrency(), prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } })]);
  const fmt = (kind: "text" | "money" | "number", v: string | number | null) => {
    if (v === null || v === undefined || v === "") return "";
    if (kind === "money") return formatCurrency(v, currency);
    if (kind === "number") return Number(v).toLocaleString("en-US", { maximumFractionDigits: 4 });
    return String(v);
  };
  return buildTablesPdf(
    tables.map((t) => ({
      title: t.title,
      columns: t.columns.map((c) => ({ label: c.label, align: c.kind === "text" ? ("left" as const) : ("right" as const) })),
      rows: t.rows.map((r) => r.map((v, i) => fmt(t.columns[i]!.kind, v))),
      totals: t.totals?.map((v, i) => fmt(t.columns[i]!.kind, v)),
    })),
    { business: setting?.businessName ?? "STONEXT", subtitle: periodLabel }
  );
}
