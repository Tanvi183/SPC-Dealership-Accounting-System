import { NextResponse, type NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getRequestIp } from "@/lib/audit";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { companySummary, getCompany } from "@/lib/company";
import { buildTablesPdf } from "@/lib/export/pdf";
import { buildXlsx } from "@/lib/export/xlsx";

export const dynamic = "force-dynamic";

/** GET /api/company/statement?format=pdf|xlsx → the company statement (Admin and Shareholders). */
export async function GET(req: NextRequest) {
  let session;
  try {
    session = await requirePermission("catalog:view_cost");
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.message.startsWith("Authentication") ? 401 : 403 });
    }
    throw error;
  }
  const company = await getCompany();
  if (!company) return NextResponse.json({ error: "No company set up" }, { status: 404 });
  const asPdf = new URL(req.url).searchParams.get("format") === "pdf";
  const [summary, currency, setting] = await Promise.all([
    companySummary(company),
    getCurrency(),
    prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } }),
  ]);
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);
  const title = `Statement with ${company.name}${company.dealerCode ? ` (dealer code ${company.dealerCode})` : ""}`;
  const stamp = new Date().toISOString().slice(0, 10);

  let file: Uint8Array;
  if (asPdf) {
    file = buildTablesPdf(
      [
        {
          title,
          columns: [
            { label: "Date", align: "left" },
            { label: "Detail", align: "left" },
            { label: "Purchase", align: "right" },
            { label: "Paid", align: "right" },
            { label: "Balance", align: "right" },
          ],
          rows: [
            [formatDate(company.createdAt), "Opening balance", "", "", money(company.openingBalance)],
            ...summary.rows.map((r) => [formatDate(r.date), r.label, r.debit.isZero() ? "" : money(r.debit), r.credit.isZero() ? "" : money(r.credit), money(r.balance)]),
          ],
          totals: ["", summary.owed.lt(0) ? "Advance with company" : "Total owed", "", "", money(summary.owed.abs())],
        },
      ],
      { business: setting?.businessName ?? "SPC Dealership", subtitle: `As of ${formatDate(new Date())}` }
    );
  } else {
    file = buildXlsx([
      {
        name: "Statement",
        rows: [
          [title],
          [`As of ${stamp}`],
          [],
          ["Date", "Detail", "Purchase", "Paid", "Balance"],
          [formatDate(company.createdAt), "Opening balance", null, null, company.openingBalance.toNumber()],
          ...summary.rows.map((r) => [formatDate(r.date), r.label, r.debit.isZero() ? null : r.debit.toNumber(), r.credit.isZero() ? null : r.credit.toNumber(), r.balance.toNumber()]),
          [null, summary.owed.lt(0) ? "Advance with company" : "Total owed", null, null, summary.owed.abs().toNumber()],
        ],
      },
    ]);
  }
  await prisma.auditLog.create({
    data: { userId: session.user.id, action: "COMPANY_STATEMENT_EXPORTED", entity: "Supplier", entityId: company.id, after: { format: asPdf ? "pdf" : "xlsx" }, ip: await getRequestIp() },
  });
  return new NextResponse(Buffer.from(file), {
    headers: {
      "Content-Type": asPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="company-statement-${stamp}.${asPdf ? "pdf" : "xlsx"}"`,
      "Cache-Control": "no-store",
    },
  });
}
