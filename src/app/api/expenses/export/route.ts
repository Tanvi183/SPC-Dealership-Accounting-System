import { NextResponse, type NextRequest } from "next/server";
import type { EntryStatus, Prisma } from "@prisma/client";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { dec, sum } from "@/lib/money";
import { visibleEntriesWhere } from "@/lib/entries/access";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { entryDateWhere, readListParams, todayKey } from "@/lib/entries/list-query";
import { buildBrandedPdf, type Tone } from "@/lib/export/branded-pdf";
import { buildBrandedXlsx } from "@/lib/export/branded-xlsx";

export const dynamic = "force-dynamic";

const STATUS: Record<EntryStatus, { label: string; tone: Tone }> = {
  APPROVED: { label: "Approved", tone: "green" },
  PENDING: { label: "Pending", tone: "amber" },
  REJECTED: { label: "Rejected", tone: "red" },
  CANCELLED: { label: "Cancelled", tone: "slate" },
  DRAFT: { label: "Draft", tone: "slate" },
};

/**
 * GET /api/expenses/export[?format=pdf] with the Expenses page's filters (status, q, categoryId,
 * from, to) → the expenses the viewer can see on that page, as .xlsx or .pdf.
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
  const p = readListParams(sp);
  const categoryId = p.raw.categoryId;
  const viewer = { id: session.user.id, role: session.user.role };

  const where: Prisma.ExpenseWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(categoryId ? { categoryId } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q ? { OR: [{ payee: { contains: p.q, mode: "insensitive" } }, { note: { contains: p.q, mode: "insensitive" } }, { paidBy: { contains: p.q, mode: "insensitive" } }] } : {}),
    ...(p.status ? { status: p.status } : {}),
  };

  const [rows, currency, today, setting, category] = await Promise.all([
    prisma.expense.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: 5000,
      include: { category: { select: { name: true } }, createdBy: { select: { name: true } } },
    }),
    getCurrency(),
    todayKey(),
    prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } }),
    categoryId ? prisma.expenseCategory.findUnique({ where: { id: categoryId }, select: { name: true } }) : null,
  ]);

  const business = setting?.businessName ?? "STONEXT";
  const generated = formatDate(today);
  const money = (v: number) => formatCurrency(v, currency);
  const n = (v: { toNumber(): number }) => Number(v.toNumber().toFixed(2));
  const approved = rows.filter((r) => r.status === "APPROVED");
  const pending = rows.filter((r) => r.status === "PENDING");
  const approvedTotal = n(sum(approved.map((r) => dec(r.amount))));
  const pendingTotal = n(sum(pending.map((r) => dec(r.amount))));

  // Biggest approved category in what is exported.
  const byCat = new Map<string, number>();
  for (const r of approved) byCat.set(r.category.name, (byCat.get(r.category.name) ?? 0) + n(r.amount));
  const top = [...byCat.entries()].sort((a, b) => b[1] - a[1])[0];

  const filters = [
    p.from || p.to ? `${p.from ? formatDate(p.from) : "Start"} to ${p.to ? formatDate(p.to) : "today"}` : "All dates",
    p.status ? STATUS[p.status].label : null,
    category ? `Category: ${category.name}` : null,
    p.q ? `Search: "${p.q}"` : null,
  ].filter(Boolean) as string[];
  const subtitle = filters.join("  |  ");
  const title = "Expenses";
  const empty = "No expenses match these filters.";
  const cards = [
    { label: "Approved total", value: approvedTotal },
    { label: "Approved expenses", value: String(approved.length) },
    { label: "Biggest category", value: top ? top[0] : "-" },
    { label: "Waiting for approval", value: String(pending.length) },
  ];
  const totals = [
    { label: "Approved", value: approvedTotal, strong: true },
    ...(pending.length ? [{ label: "Waiting for approval", value: pendingTotal }] : []),
  ];
  const data = rows.map((r) => ({
    date: formatDate(r.entryDate),
    category: r.category.name,
    payee: [r.payee, r.note].filter(Boolean).join(" - "),
    method: PAYMENT_METHOD_LABEL[r.method],
    by: r.paidBy ? `${r.paidBy} (${r.createdBy.name})` : r.createdBy.name,
    status: STATUS[r.status],
    amount: n(r.amount),
  }));

  const file = asPdf
    ? buildBrandedPdf({
        business,
        title,
        subtitle,
        generated,
        cards: cards.map((c) => ({ label: c.label, value: typeof c.value === "number" && c.label === "Approved total" ? money(c.value) : String(c.value) })),
        section: "Expenses",
        columns: [
          { label: "Date", weight: 70 },
          { label: "Category", weight: 80, bold: true },
          { label: "Paid to / note", weight: 120 },
          { label: "Paid from", weight: 58, muted: true },
          { label: "By", weight: 72, muted: true },
          { label: "Status", weight: 62 },
          { label: "Amount", weight: 78, align: "right" },
        ],
        rows: data.map((r) => ({
          cells: [r.date, r.category, r.payee, r.method, r.by, r.status.label, money(r.amount)],
          tag: { col: 5, tone: r.status.tone },
          amountTone: r.status.tone === "green" ? "ink" : "slate",
        })),
        empty,
        totals: totals.map((t) => ({ ...t, value: money(t.value) })),
      })
    : buildBrandedXlsx({
        business,
        title,
        subtitle,
        generated,
        sheetName: "Expenses",
        section: "Expenses",
        cards,
        columns: [
          { label: "Date", width: 14, kind: "muted" },
          { label: "Category", width: 20, kind: "bold" },
          { label: "Paid to / note", width: 44 },
          { label: "Paid from", width: 14, kind: "muted" },
          { label: "By", width: 24, kind: "muted" },
          { label: "Status", width: 14 },
          { label: `Amount (${currency})`, width: 20, kind: "money" },
        ],
        rows: data.map((r) => ({
          cells: [r.date, r.category, r.payee, r.method, r.by, r.status.label, r.amount],
          tag: { col: 5, tone: r.status.tone },
          amountTone: r.status.tone === "green" ? "ink" : "slate",
        })),
        empty,
        totals,
      });

  await prisma.auditLog.create({
    data: {
      userId: session.user.id,
      action: "REPORT_EXPORTED",
      entity: "Report",
      entityId: "expenses",
      after: { format: asPdf ? "pdf" : "xlsx", filters: subtitle },
      ip: await getRequestIp(),
    },
  });
  return new NextResponse(Buffer.from(file), {
    headers: {
      "Content-Type": asPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="spc-expenses-${p.from ?? "all"}${p.to ? `_${p.to}` : ""}.${asPdf ? "pdf" : "xlsx"}"`,
      "Cache-Control": "no-store",
    },
  });
}
