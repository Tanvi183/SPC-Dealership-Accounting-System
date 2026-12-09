import { NextResponse, type NextRequest } from "next/server";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { cashBalances } from "@/lib/finance";
import { investmentTotals, moneyEntryLabel } from "@/lib/money-book";
import { buildMoneyPdf } from "@/lib/export/money-pdf";
import { buildMoneyXlsx } from "@/lib/export/money-xlsx";
import { todayKey } from "@/lib/entries/list-query";

export const dynamic = "force-dynamic";

/** GET /api/money/export[?format=pdf] → Investment & Money history (with its key totals), .xlsx or .pdf. */
export async function GET(req: NextRequest) {
  let session;
  try {
    session = await requireAnyPermission(["catalog:view_cost"]);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.message.startsWith("Authentication") ? 401 : 403 });
    }
    throw error;
  }
  const asPdf = req.nextUrl.searchParams.get("format") === "pdf";

  const [currency, cash, totals, entries, today, setting] = await Promise.all([
    getCurrency(),
    cashBalances(),
    investmentTotals(),
    prisma.moneyEntry.findMany({ orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }], include: { createdBy: { select: { name: true } } } }),
    todayKey(),
    prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } }),
  ]);
  const business = setting?.businessName ?? "STONEXT";
  const generated = formatDate(today);
  const n = (v: { toNumber(): number }) => Number(v.toNumber().toFixed(2));
  // PDF fonts have no arrow; spell it out in both files.
  const words = (s: string) => s.replace(/\s*→\s*/g, " to ");
  const rows = entries.map((e) => ({
    date: formatDate(e.entryDate),
    kind: e.type,
    what: words(moneyEntryLabel(e)),
    amount: e.type === "WITHDRAWAL" ? -n(e.amount) : n(e.amount),
    note: e.note ?? "",
    by: e.createdBy.name,
  }));
  const cards = [
    { label: "Total investment", value: n(totals.net) },
    { label: "Cash in hand", value: n(cash.CASH.balance) },
    { label: "Bank account", value: n(cash.BANK.balance) },
    { label: "Mobile banking", value: n(cash.MOBILE.balance) },
  ];
  const totalRows = [
    { label: "Money added", value: n(totals.putIn) },
    { label: "Money deducted", value: -n(totals.takenOut) },
    { label: "Total investment", value: n(totals.net), strong: true },
  ];
  const money = (v: number) => formatCurrency(v, currency);

  const file = asPdf
    ? buildMoneyPdf({
        business,
        generated,
        cards: cards.map((c) => ({ label: c.label, value: money(c.value) })),
        rows: rows.map((r) => ({ ...r, amount: `${r.amount > 0 && r.kind === "INVESTMENT" ? "+" : ""}${money(r.amount)}` })),
        totals: totalRows.map((t) => ({ ...t, value: money(t.value) })),
      })
    : buildMoneyXlsx({ business, currency, generated, cards, rows, totals: totalRows });

  await prisma.auditLog.create({
    data: {
      userId: session.user.id,
      action: "REPORT_EXPORTED",
      entity: "Report",
      entityId: "investment-money",
      after: { format: asPdf ? "pdf" : "xlsx" },
      ip: await getRequestIp(),
    },
  });
  return new NextResponse(Buffer.from(file), {
    headers: {
      "Content-Type": asPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="spc-investment-money-${today}.${asPdf ? "pdf" : "xlsx"}"`,
      "Cache-Control": "no-store",
    },
  });
}
