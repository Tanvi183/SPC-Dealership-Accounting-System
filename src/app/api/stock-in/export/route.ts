import { NextResponse, type NextRequest } from "next/server";
import type { EntryStatus, Prisma } from "@prisma/client";
import { requireAnyPermission } from "@/lib/auth-guards";
import { AuthorizationError, hasPermission } from "@/lib/permissions";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO, sum, type Decimal } from "@/lib/money";
import { unpaidByPurchase } from "@/lib/company";
import { supplierBalances } from "@/lib/finance";
import { visibleEntriesWhere } from "@/lib/entries/access";
import { entryDateWhere, readListParams, todayKey } from "@/lib/entries/list-query";
import { buildBrandedPdf, type BrandedColumn, type Tone } from "@/lib/export/branded-pdf";
import { buildBrandedXlsx, type BrandedSheet } from "@/lib/export/branded-xlsx";

export const dynamic = "force-dynamic";

const STATUS: Record<EntryStatus, { label: string; tone: Tone }> = {
  APPROVED: { label: "Approved", tone: "green" },
  PENDING: { label: "Pending", tone: "amber" },
  REJECTED: { label: "Rejected", tone: "red" },
  CANCELLED: { label: "Cancelled", tone: "slate" },
  DRAFT: { label: "Draft", tone: "slate" },
};

/**
 * GET /api/stock-in/export[?format=pdf] with the Stock In page's filters (status, q, supplierId,
 * from, to) → the deliveries the viewer can see on that page, as .xlsx or .pdf.
 * Money columns only for roles that see cost prices (Admin, Shareholder), as on the page.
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
  const supplierId = p.raw.supplierId;
  const viewer = { id: session.user.id, role: session.user.role };
  const cost = hasPermission(session.user.role, "catalog:view_cost");

  const where: Prisma.StockInWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(supplierId ? { supplierId } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q ? { OR: [{ documentNo: { contains: p.q, mode: "insensitive" } }, { supplierRef: { contains: p.q, mode: "insensitive" } }] } : {}),
    ...(p.status ? { status: p.status } : {}),
  };

  const [rows, currency, today, setting, supplierCount, supplier] = await Promise.all([
    prisma.stockIn.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: 5000,
      include: { supplier: { select: { name: true } }, createdBy: { select: { name: true } }, _count: { select: { items: true } } },
    }),
    getCurrency(),
    todayKey(),
    prisma.setting.findUnique({ where: { id: "default" }, select: { businessName: true } }),
    prisma.supplier.count({ where: { deletedAt: null } }),
    supplierId ? prisma.supplier.findUnique({ where: { id: supplierId }, select: { name: true } }) : null,
  ]);

  const approved = rows.filter((r) => r.status === "APPROVED");
  const pending = rows.filter((r) => r.status === "PENDING");
  const suppliersInFile = [...new Set(approved.map((r) => r.supplierId))];
  const [pieces, balances, allPurchases] = await Promise.all([
    prisma.stockInItem.groupBy({ by: ["stockInId"], where: { stockInId: { in: rows.map((r) => r.id) } }, _sum: { quantity: true } }),
    cost ? supplierBalances() : Promise.resolve(null),
    cost && suppliersInFile.length
      ? prisma.stockIn.findMany({ where: { status: "APPROVED", supplierId: { in: suppliersInFile } }, select: { id: true, supplierId: true, entryDate: true, subtotal: true } })
      : Promise.resolve([]),
  ]);
  const piecesOf = new Map(pieces.map((g) => [g.stockInId, g._sum.quantity?.toNumber() ?? 0]));

  // Still unpaid per delivery: all money paid to the company settles the oldest deliveries first.
  const unpaid = new Map<string, Decimal>();
  for (const sid of suppliersInFile) {
    const b = balances?.get(sid);
    if (!b) continue;
    const list = allPurchases.filter((x) => x.supplierId === sid).map((x) => ({ id: x.id, date: x.entryDate, amount: x.subtotal }));
    for (const [id, left] of unpaidByPurchase(b.opening, list, b.paid.plus(b.discounts))) unpaid.set(id, left);
  }

  const business = setting?.businessName ?? "STONEXT";
  const generated = formatDate(today);
  const money = (v: number) => formatCurrency(v, currency);
  const n = (v: { toNumber(): number }) => Number(v.toNumber().toFixed(2));
  const showSupplier = supplierCount > 1;
  const piecesIn = approved.reduce((a, r) => a + (piecesOf.get(r.id) ?? 0), 0);
  const goods = n(sum(approved.map((r) => r.subtotal)));
  const transport = n(sum(approved.map((r) => r.transportCost)));
  const paidOnDelivery = n(sum(approved.map((r) => r.paidAmount)));
  const stillUnpaid = n(sum(approved.map((r) => unpaid.get(r.id) ?? ZERO).filter((d) => d.gt(0))));
  const owed = balances ? n(sum([...balances.values()].map((b) => b.payable))) : 0;

  const filters = [
    p.from || p.to ? `${p.from ? formatDate(p.from) : "Start"} to ${p.to ? formatDate(p.to) : "today"}` : "All dates",
    p.status ? STATUS[p.status].label : null,
    supplier ? `Supplier: ${supplier.name}` : null,
    p.q ? `Search: "${p.q}"` : null,
  ].filter(Boolean) as string[];
  const subtitle = filters.join("  |  ");
  const title = "Stock In";
  const empty = "No deliveries match these filters.";
  const count = (k: number, one: string, many: string) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;

  const cards: BrandedSheet["cards"] = cost
    ? [
        { label: "Purchases", value: goods },
        { label: "Pieces received", value: piecesIn.toLocaleString("en-US") },
        owed < 0 ? { label: "Advance with company", value: -owed } : { label: "Owed to company", value: owed },
        { label: "Waiting for approval", value: String(pending.length) },
      ]
    : [
        { label: "Pieces received", value: piecesIn.toLocaleString("en-US") },
        { label: "Approved deliveries", value: String(approved.length) },
        { label: "Waiting for approval", value: String(pending.length) },
      ];
  const totals = cost
    ? [
        { label: `Goods value (${count(approved.length, "delivery", "deliveries")})`, value: goods, strong: true },
        ...(transport ? [{ label: "Transport", value: transport }] : []),
        { label: "Paid on delivery", value: paidOnDelivery },
        { label: "Still unpaid", value: stillUnpaid },
      ]
    : [];

  const data = rows.map((r) => {
    const live = r.status === "APPROVED" || r.status === "PENDING";
    const left = unpaid.get(r.id) ?? r.subtotal.minus(r.paidAmount).minus(r.discount);
    const leftN = left.gt(0) ? n(left) : 0;
    return {
      date: formatDate(r.entryDate),
      grn: r.documentNo ?? "Draft",
      ref: r.supplierRef ?? "",
      supplier: r.supplier.name,
      products: r._count.items,
      pieces: piecesOf.get(r.id) ?? 0,
      status: STATUS[r.status],
      by: r.createdBy.name,
      goods: n(r.subtotal),
      transport: n(r.transportCost),
      paid: n(r.paidAmount),
      live,
      left: leftN,
      leftText: !live ? "-" : leftN > 0 ? money(leftN) : "Paid",
    };
  });
  const tone = (live: boolean): Tone => (live ? "ink" : "slate");

  let file: Uint8Array;
  if (asPdf) {
    const columns: BrandedColumn[] = [
      { label: "Date", weight: 66 },
      { label: "GRN", weight: cost ? 108 : 100, bold: true },
      ...(cost ? [] : [{ label: "Company invoice", weight: 96 }]),
      ...(showSupplier ? [{ label: "Supplier", weight: 90 }] : []),
      { label: "Pieces", weight: cost ? 60 : 80, muted: true },
      { label: "Status", weight: 66 },
      ...(cost
        ? ([
            { label: "Goods value", weight: 82, align: "right" },
            { label: "Paid", weight: 74, align: "right" },
            { label: "Unpaid", weight: 76, align: "right" },
          ] as BrandedColumn[])
        : [{ label: "Entered by", weight: 90, muted: true }]),
    ];
    file = buildBrandedPdf({
      business,
      title,
      subtitle,
      generated,
      cards: cards.map((c) => ({ label: c.label, value: typeof c.value === "number" ? money(c.value) : c.value })),
      section: "Deliveries",
      columns,
      rows: data.map((r) => {
        const cells = [
          r.date,
          r.grn,
          ...(cost ? [] : [r.ref]),
          ...(showSupplier ? [r.supplier] : []),
          count(r.pieces, "pc", "pcs"),
          r.status.label,
          ...(cost ? [money(r.goods), r.paid > 0 ? money(r.paid) : "-", r.leftText] : [r.by]),
        ];
        return { cells, tag: { col: cells.indexOf(r.status.label), tone: r.status.tone }, amountTone: tone(r.live) };
      }),
      empty,
      totals: totals.map((t) => ({ ...t, value: money(t.value) })),
    });
  } else {
    file = buildBrandedXlsx({
      business,
      title,
      subtitle,
      generated,
      sheetName: "Stock In",
      section: "Deliveries",
      cards,
      columns: [
        { label: "Date", width: 14, kind: "muted" },
        { label: "GRN", width: 18, kind: "bold" },
        { label: "Company invoice", width: 18 },
        ...(showSupplier ? [{ label: "Supplier", width: 24 }] : []),
        { label: "Products", width: 11, kind: "muted" },
        { label: "Pieces", width: 12 },
        { label: "Status", width: 14 },
        { label: "Entered by", width: 20, kind: "muted" },
        ...(cost
          ? ([
              { label: `Goods value (${currency})`, width: 19, kind: "money" },
              { label: `Transport (${currency})`, width: 17, kind: "money" },
              { label: `Paid (${currency})`, width: 16, kind: "money" },
              { label: `Unpaid (${currency})`, width: 17, kind: "money" },
            ] as BrandedSheet["columns"])
          : []),
      ],
      rows: data.map((r) => {
        const cells: Array<string | number | null> = [
          r.date,
          r.grn,
          r.ref,
          ...(showSupplier ? [r.supplier] : []),
          String(r.products),
          r.pieces.toLocaleString("en-US"),
          r.status.label,
          r.by,
          ...(cost ? [r.goods, r.transport || null, r.paid || null, !r.live ? null : r.left > 0 ? r.left : "Paid"] : []),
        ];
        return { cells, tag: { col: showSupplier ? 6 : 5, tone: r.status.tone }, amountTone: tone(r.live) };
      }),
      empty,
      totals,
    });
  }

  await prisma.auditLog.create({
    data: {
      userId: session.user.id,
      action: "REPORT_EXPORTED",
      entity: "Report",
      entityId: "stock-in",
      after: { format: asPdf ? "pdf" : "xlsx", filters: subtitle },
      ip: await getRequestIp(),
    },
  });
  return new NextResponse(Buffer.from(file), {
    headers: {
      "Content-Type": asPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="spc-stock-in-${p.from ?? "all"}${p.to ? `_${p.to}` : ""}.${asPdf ? "pdf" : "xlsx"}"`,
      "Cache-Control": "no-store",
    },
  });
}
