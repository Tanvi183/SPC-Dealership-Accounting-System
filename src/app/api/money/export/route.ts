import { NextResponse, type NextRequest } from "next/server";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { cashBalances } from "@/lib/finance";
import { investmentTotals, moneyEntryLabel } from "@/lib/money-book";
import { buildBrandedPdf, type Tone } from "@/lib/export/branded-pdf";
import { buildBrandedXlsx } from "@/lib/export/branded-xlsx";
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

  const KIND: Record<string, { label: string; tone: Tone }> = {
    INVESTMENT: { label: "Added", tone: "green" },
    WITHDRAWAL: { label: "Deducted", tone: "red" },
    TRANSFER: { label: "Moved", tone: "indigo" },
  };
  const amountTone = (k: string): Tone => (k === "INVESTMENT" ? "green" : k === "WITHDRAWAL" ? "red" : "ink");
  const title = "Investment & Money - History";
  const empty = "No investments or transfers yet.";

  const file = asPdf
    ? buildBrandedPdf({
        business,
        title,
        generated,
        cards: cards.map((c) => ({ label: c.label, value: money(c.value) })),
        section: "History",
        columns: [
          { label: "Date", weight: 64 },
          { label: "Type", weight: 62 },
          { label: "Details", weight: 118 },
          { label: "Note", weight: 112 },
          { label: "By", weight: 75, muted: true },
          { label: "Amount", weight: 84, align: "right" },
        ],
        rows: rows.map((r) => ({
          cells: [r.date, KIND[r.kind]!.label, r.what, r.note, r.by, `${r.kind === "INVESTMENT" ? "+" : ""}${money(r.amount)}`],
          tag: { col: 1, tone: KIND[r.kind]!.tone },
          amountTone: amountTone(r.kind),
        })),
        empty,
        totals: totalRows.map((t) => ({ ...t, value: money(t.value) })),
      })
    : buildBrandedXlsx({
        business,
        title,
        generated,
        sheetName: "History",
        section: "History",
        cards,
        columns: [
          { label: "Date", width: 14, kind: "muted" },
          { label: "Type", width: 13 },
          { label: "Details", width: 30 },
          { label: "Note", width: 30 },
          { label: "By", width: 18, kind: "muted" },
          { label: `Amount (${currency})`, width: 20, kind: "money" },
        ],
        rows: rows.map((r) => ({
          cells: [r.date, KIND[r.kind]!.label, r.what, r.note, r.by, r.amount],
          tag: { col: 1, tone: KIND[r.kind]!.tone },
          amountTone: amountTone(r.kind),
        })),
        empty,
        totals: totalRows,
      });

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
