import { NextResponse, type NextRequest } from "next/server";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { cashBalances } from "@/lib/finance";
import { investmentTotals, moneyEntryLabel } from "@/lib/money-book";
import { listArchive } from "@/lib/archive";
import { buildXlsx } from "@/lib/export/xlsx";
import { buildTablesPdf, type PdfTable } from "@/lib/export/pdf";
import { todayKey } from "@/lib/entries/list-query";

export const dynamic = "force-dynamic";

type Kind = "text" | "money";
interface Table {
  title: string;
  columns: Array<{ label: string; kind: Kind }>;
  rows: Array<Array<string | number | null>>;
  totals?: Array<string | number | null>;
}

/** GET /api/money/export[?format=pdf] → the whole Investment & Money section: summary, history and archive. */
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

  const [currency, cash, totals, entries, archived, today, setting] = await Promise.all([
    getCurrency(),
    cashBalances(),
    investmentTotals(),
    prisma.moneyEntry.findMany({ orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }], include: { createdBy: { select: { name: true } } } }),
    listArchive("MoneyEntry", 1000),
    todayKey(),
    prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } }),
  ]);
  const n = (v: { toNumber(): number }) => Number(v.toNumber().toFixed(2));
  // PDF fonts have no arrow; spell it out in both files.
  const words = (s: string) => s.replace(/\s*→\s*/g, " to ");
  const sign = (type: string, v: number) => (type === "WITHDRAWAL" ? -v : v);

  const tables: Table[] = [
    {
      title: "Summary",
      columns: [{ label: "Item", kind: "text" }, { label: "Amount", kind: "money" }],
      rows: [
        ["Money added (investment)", n(totals.putIn)],
        ["Money deducted", n(totals.takenOut)],
        ["Total investment", n(totals.net)],
        ["Cash in hand", n(cash.CASH.balance)],
        ["Bank account", n(cash.BANK.balance)],
        ["Mobile banking", n(cash.MOBILE.balance)],
      ],
      totals: ["Money on hand (cash + bank + mobile)", n(cash.CASH.balance.plus(cash.BANK.balance).plus(cash.MOBILE.balance))],
    },
    {
      title: "History",
      columns: [
        { label: "Date", kind: "text" },
        { label: "What", kind: "text" },
        { label: "Amount", kind: "money" },
        { label: "Note", kind: "text" },
        { label: "By", kind: "text" },
      ],
      rows: entries.map((e) => [formatDate(e.entryDate), words(moneyEntryLabel(e)), sign(e.type, n(e.amount)), e.note ?? "", e.createdBy.name]),
    },
    {
      title: "Archive (deleted entries)",
      columns: [
        { label: "Deleted on", kind: "text" },
        { label: "What", kind: "text" },
        { label: "Entry date", kind: "text" },
        { label: "Amount", kind: "money" },
        { label: "Deleted by", kind: "text" },
        { label: "Restored", kind: "text" },
      ],
      rows: archived.map((r) => [
        formatDateTime(r.deletedAt),
        words(`${r.reference} (${r.detail})`),
        formatDate(r.entryDate),
        r.amount ? Number(r.amount) : null,
        r.deletedBy,
        r.restored ? formatDate(r.restored.at) : "No",
      ]),
    },
  ];

  const subtitle = `Investment & Money · as of ${formatDate(today)}`;
  const file = asPdf
    ? buildTablesPdf(
        tables.map(
          (t): PdfTable => {
            const fmt = (i: number, v: string | number | null) =>
              v === null || v === "" ? "" : t.columns[i]!.kind === "money" ? formatCurrency(v, currency) : String(v);
            return {
              title: t.title,
              columns: t.columns.map((c) => ({ label: c.label, align: c.kind === "money" ? "right" : "left" })),
              rows: t.rows.map((r) => r.map((v, i) => fmt(i, v))),
              totals: t.totals?.map((v, i) => fmt(i, v)),
            };
          }
        ),
        { business: setting?.businessName ?? "STONEXT", subtitle }
      )
    : buildXlsx(
        tables.map((t) => ({
          name: t.title.slice(0, 31),
          rows: [[`${t.title} · ${subtitle}`], [], t.columns.map((c) => c.label), ...t.rows, ...(t.totals ? [t.totals] : [])],
        }))
      );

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
