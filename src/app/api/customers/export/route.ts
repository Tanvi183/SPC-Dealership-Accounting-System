import { NextResponse, type NextRequest } from "next/server";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO, sum } from "@/lib/money";
import { customerBalances } from "@/lib/finance";
import { todayKey } from "@/lib/entries/list-query";
import { buildBrandedPdf, type Tone } from "@/lib/export/branded-pdf";
import { buildBrandedXlsx } from "@/lib/export/branded-xlsx";

export const dynamic = "force-dynamic";

const SHOW_LABEL = { active: "All customers", owing: "With due", archived: "Archived" } as const;
type Show = keyof typeof SHOW_LABEL;

/**
 * GET /api/customers/export[?format=pdf] with the Customers page's filters (show, q, sort) →
 * the customer list with dues, as .xlsx or .pdf. Every role sees customer dues, as on the page.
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
  const sp = req.nextUrl.searchParams;
  const asPdf = sp.get("format") === "pdf";
  const q = sp.get("q")?.trim() ?? "";
  const show: Show = sp.get("show") === "owing" || sp.get("show") === "archived" ? (sp.get("show") as Show) : "active";
  const sort = sp.get("sort") === "due" ? "due" : "name";

  const rows = await prisma.customer.findMany({
    where: { isWalkIn: false },
    orderBy: { name: "asc" },
    select: { id: true, name: true, phone: true, address: true, approvalStatus: true, deletedAt: true },
  });
  const ids = rows.map((r) => r.id);
  const [balances, activity, currency, today, setting] = await Promise.all([
    customerBalances(ids),
    prisma.sale.groupBy({ by: ["customerId"], where: { status: "APPROVED", customerId: { in: ids } }, _count: true, _max: { entryDate: true } }),
    getCurrency(),
    todayKey(),
    prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } }),
  ]);
  const last = new Map(activity.map((a) => [a.customerId, { count: a._count, date: a._max.entryDate }]));
  const all = rows.map((r) => ({ ...r, due: balances.get(r.id)?.due ?? ZERO, activity: last.get(r.id) }));

  // Same lists as the page: archived customers who still owe count under "With due".
  const active = all.filter((r) => !r.deletedAt);
  const owing = all.filter((r) => r.due.gt(0));
  const archived = all.filter((r) => r.deletedAt);
  const needle = q.toLowerCase();
  let list = (show === "archived" ? archived : show === "owing" ? owing : active).filter(
    (r) => !needle || r.name.toLowerCase().includes(needle) || (r.phone ?? "").includes(q)
  );
  if (sort === "due") list = [...list].sort((a, b) => b.due.comparedTo(a.due) || a.name.localeCompare(b.name));

  const business = setting?.businessName ?? "STONEXT";
  const generated = formatDate(today);
  const money = (v: number) => formatCurrency(v, currency);
  const n = (v: { toNumber(): number }) => Number(v.toNumber().toFixed(2));
  const totalDue = n(sum(owing.map((r) => r.due)));
  const biggest = [...owing].sort((a, b) => b.due.comparedTo(a.due))[0];
  const listDue = n(sum(list.filter((r) => r.due.gt(0)).map((r) => r.due)));
  const listCredit = n(sum(list.filter((r) => r.due.lt(0)).map((r) => r.due.negated())));

  const subtitle = [SHOW_LABEL[show], q ? `Search: "${q}"` : null, sort === "due" ? "Biggest due first" : null].filter(Boolean).join("  |  ");
  const title = "Customers & Dues";
  const empty = q ? "No customers match this search." : "No customers here.";
  const cards = [
    { label: "Active customers", value: String(active.length) },
    { label: "Total due", value: totalDue },
    { label: "Customers with due", value: String(owing.length) },
    { label: "Largest due", value: biggest ? n(biggest.due) : 0 },
  ];
  const totals = [
    { label: `Due in this list (${list.filter((r) => r.due.gt(0)).length})`, value: listDue, strong: true },
    ...(listCredit ? [{ label: "Customers in credit", value: listCredit }] : []),
  ];

  const data = list.map((r) => {
    const due = n(r.due);
    const state: { label: string; tone: Tone } = due > 0 ? { label: "Owes", tone: "amber" } : due < 0 ? { label: "In credit", tone: "green" } : { label: "Paid up", tone: "slate" };
    const flags = [r.deletedAt ? "archived" : null, r.approvalStatus === "PENDING" ? "awaiting approval" : null].filter(Boolean);
    return {
      name: flags.length ? `${r.name} (${flags.join(", ")})` : r.name,
      phone: r.phone ?? "",
      address: r.address ?? "",
      lastSale: r.activity?.date ? formatDate(r.activity.date) : "No sales yet",
      invoices: r.activity?.count ?? 0,
      state,
      due: Math.abs(due),
      dueTone: (due > 0 ? "amber" : due < 0 ? "green" : "slate") as Tone,
    };
  });

  const file = asPdf
    ? buildBrandedPdf({
        business,
        title,
        subtitle,
        generated,
        cards: cards.map((c) => ({ label: c.label, value: typeof c.value === "number" ? money(c.value) : c.value })),
        section: "Customers",
        columns: [
          { label: "Customer", weight: 152, bold: true },
          { label: "Phone", weight: 74, muted: true },
          { label: "Address", weight: 98, muted: true },
          { label: "Last sale", weight: 68 },
          { label: "Status", weight: 62 },
          { label: "Due", weight: 80, align: "right" },
        ],
        rows: data.map((r) => ({
          cells: [r.name, r.phone, r.address, r.lastSale, r.state.label, money(r.due)],
          tag: { col: 4, tone: r.state.tone },
          amountTone: r.dueTone === "amber" ? "ink" : r.dueTone,
        })),
        empty,
        totals: totals.map((t) => ({ ...t, value: money(t.value) })),
      })
    : buildBrandedXlsx({
        business,
        title,
        subtitle,
        generated,
        sheetName: "Customers",
        section: "Customers",
        cards,
        columns: [
          { label: "Customer", width: 36, kind: "bold" },
          { label: "Phone", width: 16 },
          { label: "Address", width: 34, kind: "muted" },
          { label: "Last sale", width: 14 },
          { label: "Invoices", width: 10, kind: "muted" },
          { label: "Status", width: 13 },
          { label: `Due (${currency})`, width: 18, kind: "money" },
        ],
        rows: data.map((r) => ({
          cells: [r.name, r.phone, r.address, r.lastSale, String(r.invoices), r.state.label, r.due],
          tag: { col: 5, tone: r.state.tone },
          amountTone: r.dueTone === "amber" ? "ink" : r.dueTone,
        })),
        empty,
        totals,
      });

  await prisma.auditLog.create({
    data: {
      userId: session.user.id,
      action: "REPORT_EXPORTED",
      entity: "Report",
      entityId: "customers",
      after: { format: asPdf ? "pdf" : "xlsx", filters: subtitle },
      ip: await getRequestIp(),
    },
  });
  return new NextResponse(Buffer.from(file), {
    headers: {
      "Content-Type": asPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="spc-customers-${show}-${today}.${asPdf ? "pdf" : "xlsx"}"`,
      "Cache-Control": "no-store",
    },
  });
}
