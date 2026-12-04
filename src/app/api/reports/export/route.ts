import { NextResponse, type NextRequest } from "next/server";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { buildReport, isReportKey, reportsFor, REPORTS, type ReportKey } from "@/lib/reports";
import { readReportRange } from "@/lib/report-range";
import { buildXlsx } from "@/lib/export/xlsx";
import { buildTablesPdf } from "@/lib/export/pdf";
import { formatCurrency } from "@/lib/format";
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
  const file = asPdf ? await pdfFor(tables, range.label) : buildXlsx(
    tables.map((t) => ({
      name: REPORTS[t.key].title,
      rows: [[`${t.title} · ${range.label}`], [], t.columns.map((c) => c.label), ...t.rows, ...(t.totals ? [t.totals] : [])],
    }))
  );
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
    { business: setting?.businessName ?? "SPC Dealership", subtitle: periodLabel }
  );
}
