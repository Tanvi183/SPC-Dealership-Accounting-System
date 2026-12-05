import { NextResponse, type NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getRequestIp } from "@/lib/audit";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { companySummary, getCompany } from "@/lib/company";
import { buildStatementPdf } from "@/lib/export/statement-pdf";
import { sum, type Decimal } from "@/lib/money";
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
    prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true, address: true, phone: true } }),
  ]);
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);
  const title = `Statement with ${company.name}${company.dealerCode ? ` (dealer code ${company.dealerCode})` : ""}`;
  const stamp = new Date().toISOString().slice(0, 10);

  let file: Uint8Array;
  if (asPdf) {
    const bal = (v: Decimal) => (v.lt(0) ? `${money(v.negated())} adv.` : money(v));
    const purchases = sum(summary.rows.map((r) => r.debit));
    const paid = sum(summary.rows.map((r) => r.credit));
    const advance = summary.owed.lt(0);
    file = buildStatementPdf({
      business: { name: setting?.businessName ?? "SPC Dealership", address: setting?.address, phone: setting?.phone },
      asOf: formatDate(new Date()),
      period: `${formatDate(company.createdAt)} to ${formatDate(new Date())}`,
      generatedBy: session.user.name ?? "Admin",
      company: { name: company.name, dealerCode: company.dealerCode, contactPerson: company.contactPerson, phone: company.phone, email: company.email, address: company.address },
      summary: [
        { label: company.openingBalance.lt(0) ? "Opening advance" : "Opening balance", value: money(company.openingBalance.abs()) },
        { label: "Total purchases", value: money(purchases) },
        { label: "Total paid", value: money(paid) },
        { label: "Credit limit", value: company.creditLimit.gt(0) ? money(company.creditLimit) : "Not set" },
        { label: "Payment terms", value: company.paymentTermsDays > 0 ? `${company.paymentTermsDays} days` : "Not set" },
        { label: advance ? "Advance with company" : "Closing balance", value: money(summary.owed.abs()), strong: true },
      ],
      rows: [
        { date: formatDate(company.createdAt), detail: "Opening balance", purchase: "", paid: "", balance: bal(company.openingBalance), opening: true },
        ...summary.rows.map((r) => ({ date: formatDate(r.date), detail: r.label, purchase: r.debit.isZero() ? "" : money(r.debit), paid: r.credit.isZero() ? "" : money(r.credit), balance: bal(r.balance) })),
      ],
      totals: { purchase: money(purchases), paid: money(paid) },
      closing: advance
        ? { label: "Advance with company", value: money(summary.owed.negated()), advance: true }
        : { label: "Closing balance - you owe", value: money(summary.owed), advance: false },
    });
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
