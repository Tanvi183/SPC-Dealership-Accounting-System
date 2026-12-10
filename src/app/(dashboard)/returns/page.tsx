import Link from "next/link";
import { UNNAMED_BUYER } from "@/lib/walk-in";
import { RETAIL_SALES } from "@/lib/features";
import { Banknote, FileDown, FileSpreadsheet, FileText, Plus, ReceiptText, Undo2 } from "lucide-react";
import type { EntryStatus, Prisma, RefundType } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO, sum, type Decimal } from "@/lib/money";
import { visibleEntriesWhere } from "@/lib/entries/access";
import { hasSqftSize, sqftOf } from "@/lib/entries/lines";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams } from "@/lib/entries/list-query";
import { REFUND_LABEL } from "@/lib/modules/returns";
import { PageHeader } from "@/components/page-header";
import { FilterBar, LinkButton, Pager, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { StatTile, StatusTabs } from "@/components/entries/list-kit";

type Item = { quantity: Decimal; condition: "GOOD" | "DAMAGED"; saleItem: { unitsPerBox: Decimal; sqftPerBox: Decimal } };

/** Pieces (and sq ft, for items that have a size) back in good and damaged condition. */
function tally(items: Item[]) {
  const t = { goodPcs: ZERO, damagedPcs: ZERO, goodSqft: ZERO, damagedSqft: ZERO };
  for (const i of items) {
    const sqft = hasSqftSize(i.saleItem.unitsPerBox, i.saleItem.sqftPerBox) ? sqftOf(i.quantity, i.saleItem.unitsPerBox, i.saleItem.sqftPerBox) : ZERO;
    if (i.condition === "GOOD") {
      t.goodPcs = t.goodPcs.plus(i.quantity);
      t.goodSqft = t.goodSqft.plus(sqft);
    } else {
      t.damagedPcs = t.damagedPcs.plus(i.quantity);
      t.damagedSqft = t.damagedSqft.plus(sqft);
    }
  }
  return t;
}

const num = (x: Decimal) => x.toNumber().toLocaleString("en-US", { maximumFractionDigits: 2 });
const withSqft = (pcs: Decimal, sqft: Decimal) => `${num(pcs)} pcs${sqft.gt(0) ? ` · ${num(sqft)} sq ft` : ""}`;

const REFUND_STYLE: Record<RefundType, { icon: typeof Banknote; chip: string }> = {
  REDUCE_DUE: { icon: ReceiptText, chip: "bg-sky-50 text-sky-700 ring-sky-200" },
  CASH_REFUND: { icon: Banknote, chip: "bg-amber-50 text-amber-800 ring-amber-200" },
  CREDIT_NOTE: { icon: FileText, chip: "bg-violet-50 text-violet-700 ring-violet-200" },
};
const REFUNDS = Object.keys(REFUND_LABEL) as RefundType[];

export default async function ReturnsListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const canCreate = hasPermission(session.user.role, "entries:create");
  const p = readListParams(await searchParams);
  const refund = REFUNDS.includes(p.raw.refund as RefundType) ? (p.raw.refund as RefundType) : undefined;

  const base: Prisma.SaleReturnWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(refund ? { refundType: refund } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q
      ? {
          OR: [
            { documentNo: { contains: p.q, mode: "insensitive" } },
            { sale: { invoiceNo: { contains: p.q, mode: "insensitive" } } },
            { sale: { buyerName: { contains: p.q, mode: "insensitive" } } },
            { customer: { name: { contains: p.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  const where: Prisma.SaleReturnWhereInput = { ...base, ...(p.status ? { status: p.status } : {}) };
  const approved: Prisma.SaleReturnWhereInput = { ...base, status: "APPROVED" };
  const itemSelect = { quantity: true, condition: true, saleItem: { select: { unitsPerBox: true, sqftPerBox: true } } } as const;

  const [rows, total, counts, approvedSum, approvedItems, currency] = await Promise.all([
    prisma.saleReturn.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        customer: { select: { name: true, isWalkIn: true } },
        sale: { select: { id: true, invoiceNo: true, buyerName: true } },
        createdBy: { select: { name: true } },
        items: { select: itemSelect },
      },
    }),
    prisma.saleReturn.count({ where }),
    prisma.saleReturn.groupBy({ by: ["status"], where: base, _count: true }),
    prisma.saleReturn.groupBy({ by: ["refundType"], where: approved, _sum: { total: true, refundAmount: true }, _count: true }),
    prisma.saleReturnItem.findMany({ where: { saleReturn: approved }, select: itemSelect }),
    getCurrency(),
  ]);

  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);
  const returnedValue = sum(approvedSum.map((g) => g._sum.total ?? ZERO));
  const returnCount = approvedSum.reduce((a, g) => a + g._count, 0);
  const cash = approvedSum.find((g) => g.refundType === "CASH_REFUND");
  const back = tally(approvedItems);
  const pending = counts.find((c) => c.status === ("PENDING" as EntryStatus))?._count ?? 0;
  const filtered = Boolean(p.q || p.status || refund || p.raw.from || p.raw.to);
  const nothingYet = !filtered && counts.length === 0;
  const exportQs = new URLSearchParams(
    Object.entries(p.raw).filter((e): e is [string, string] => Boolean(e[1]) && ["status", "q", "refund", "from", "to"].includes(e[0]))
  ).toString();
  const exportBtn = "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50";

  return (
    <div>
      <PageHeader
        title="Product Returns"
        description="Returns are linked to an approved invoice. Good items go back to sellable stock, damaged items to damaged stock."
        actions={
          canCreate || !nothingYet ? (
            <div className="flex flex-wrap gap-2">
              {!nothingYet && (
                <>
                  <a href={`/api/returns/export?${exportQs ? `${exportQs}&` : ""}format=pdf`} className={exportBtn}>
                    <FileDown className="h-4 w-4" /> PDF
                  </a>
                  <a href={`/api/returns/export${exportQs ? `?${exportQs}` : ""}`} className={exportBtn}>
                    <FileSpreadsheet className="h-4 w-4" /> Excel
                  </a>
                </>
              )}
              {canCreate && (
                <LinkButton href="/returns/new">
                  <Plus className="h-4 w-4" /> New return
                </LinkButton>
              )}
            </div>
          ) : undefined
        }
      />

      {nothingYet ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
            <Undo2 className="h-6 w-6" />
          </span>
          <h2 className="mt-3 text-base font-semibold text-slate-900">No returns yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            When a customer brings goods back, pick the invoice and the pieces returned. You choose whether to reduce their due, refund cash or give a credit note.
          </p>
          {canCreate && (
            <Link href="/returns/new" className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800">
              <Plus className="h-4 w-4" /> Record a return
            </Link>
          )}
        </div>
      ) : (
        <>
          <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Returned value" value={money(returnedValue)} hint={`${returnCount} approved return${returnCount === 1 ? "" : "s"}`} />
            <StatTile
              label="Back to sellable"
              value={withSqft(back.goodPcs, back.goodSqft)}
              hint={back.damagedPcs.gt(0) ? `Damaged: ${withSqft(back.damagedPcs, back.damagedSqft)}` : "No damaged returns"}
              tone={back.goodPcs.gt(0) ? "green" : undefined}
            />
            <StatTile
              label="Cash refunded"
              value={money(cash?._sum.refundAmount ?? ZERO)}
              hint={cash ? `${cash._count} cash refund${cash._count === 1 ? "" : "s"}` : "Other returns reduced dues or gave credit"}
              tone={cash?._sum.refundAmount?.gt(0) ? "amber" : undefined}
            />
            <StatTile label="Waiting for approval" value={String(pending)} hint={pending ? "Stock and dues change once approved" : "Nothing waiting"} tone={pending ? "amber" : undefined} />
          </div>

          <StatusTabs path="/returns" raw={p.raw} current={p.status} counts={counts} />

          <FilterBar
            action="/returns"
            values={p.raw}
            statuses={false}
            search="Return no., invoice no. or customer"
            selects={[{ name: "refund", label: "Refund", options: REFUNDS.map((r) => ({ value: r, label: REFUND_LABEL[r] })) }]}
          />

          <Table
            head={
              <tr>
                <th className={th}>Date</th>
                <th className={th}>Return</th>
                <th className={th}>Customer</th>
                <th className={`${th} text-right`}>Items back</th>
                <th className={th}>Refund</th>
                <th className={`${th} text-right`}>Value</th>
                <th className={th}>Status</th>
                <th className={th}>Entered by</th>
              </tr>
            }
            empty={filtered ? "No returns match these filters." : "No returns yet."}
          >
            {rows.map((r) => {
              const t = tally(r.items);
              const live = r.status === "APPROVED" || r.status === "PENDING";
              const muted = live ? "" : "text-slate-400";
              const style = REFUND_STYLE[r.refundType];
              const buyer = r.customer.isWalkIn ? r.sale.buyerName || UNNAMED_BUYER : r.customer.name;
              return (
                <tr key={r.id} className={`hover:bg-slate-50 ${live ? "" : "bg-slate-50/40"}`}>
                  <td className={`${td} whitespace-nowrap ${live ? "text-slate-600" : muted}`}>{formatDate(r.entryDate)}</td>
                  <td className={td}>
                    <Link href={`/returns/${r.id}`} className="group flex items-center gap-2.5">
                      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${live ? "bg-indigo-50 text-indigo-600" : "bg-slate-100 text-slate-400"}`}>
                        <Undo2 className="h-4 w-4" />
                      </span>
                      <span>
                        <span className={`block font-mono text-sm font-semibold group-hover:underline ${live ? "text-indigo-700" : "text-slate-500"}`}>
                          {r.documentNo ?? "Draft"}
                        </span>
                        <span className="block text-xs text-slate-400">of {r.sale.invoiceNo ?? "invoice"}</span>
                      </span>
                    </Link>
                  </td>
                  <td className={`${td} max-w-[14rem] ${muted}`}>
                    {r.customer.isWalkIn ? (
                      <span className={`block truncate ${live ? "text-slate-800" : ""}`}>{buyer}</span>
                    ) : (
                      <Link href={`/customers/${r.customerId}`} className={`block truncate hover:underline ${live ? "text-slate-800" : ""}`}>
                        {buyer}
                      </Link>
                    )}
                    <span className="block truncate text-xs text-slate-400">{r.customer.isWalkIn && RETAIL_SALES ? "Retail" : r.reason}</span>
                  </td>
                  <td className={`${tdNum} whitespace-nowrap`}>
                    {t.goodPcs.gt(0) && (
                      <span className={`block font-semibold ${live ? "text-emerald-700" : muted}`}>
                        {num(t.goodPcs)} pcs good
                        {t.goodSqft.gt(0) && <span className="block text-xs font-medium">{num(t.goodSqft)} sq ft</span>}
                      </span>
                    )}
                    {t.damagedPcs.gt(0) && (
                      <span className={`block font-semibold ${live ? "text-red-700" : muted}`}>
                        {num(t.damagedPcs)} pcs damaged
                        {t.damagedSqft.gt(0) && <span className="block text-xs font-medium">{num(t.damagedSqft)} sq ft</span>}
                      </span>
                    )}
                  </td>
                  <td className={td}>
                    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${live ? style.chip : "bg-slate-50 text-slate-400 ring-slate-200"}`}>
                      <style.icon className="h-3 w-3" />
                      {REFUND_LABEL[r.refundType]}
                    </span>
                    {r.refundType === "CASH_REFUND" && r.refundAmount.gt(0) && (
                      <span className="mt-0.5 block text-xs text-slate-400">{money(r.refundAmount)} paid back</span>
                    )}
                  </td>
                  <td className={`${tdNum} font-semibold ${live ? "text-slate-900" : muted}`}>{money(r.total)}</td>
                  <td className={td}>
                    <StatusBadge status={r.status} />
                  </td>
                  <td className={`${td} text-slate-500`}>{r.createdBy.name}</td>
                </tr>
              );
            })}
          </Table>
          <Pager page={p.page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => pageHref("/returns", p.raw, n)} />
        </>
      )}
    </div>
  );
}
