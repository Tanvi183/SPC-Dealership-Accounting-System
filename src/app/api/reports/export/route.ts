import { NextResponse, type NextRequest } from "next/server";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { buildReport, isReportKey, reportsFor, REPORTS, type ReportKey } from "@/lib/reports";
import { readReportRange } from "@/lib/report-range";
import { buildXlsx } from "@/lib/export/xlsx";

export const dynamic = "force-dynamic";

/** GET /api/reports/export?report=sales&period=month → .xlsx (report=all → one sheet per report). */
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
  const file = buildXlsx(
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
      after: { period: range.label },
      ip: await getRequestIp(),
    },
  });
  const name = `spc-${requested === "all" ? "reports" : wanted[0]}-${range.from || "all"}${range.to ? `_${range.to}` : ""}.xlsx`;
  return new NextResponse(Buffer.from(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
