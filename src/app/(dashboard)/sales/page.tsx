import Link from "next/link";
import { Archive, Eye, FileDown, FileSpreadsheet, Pencil, Plus, Printer, ReceiptText, RotateCcw, ShoppingBag, Store } from "lucide-react";
import type { EntryStatus, Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { saleDeductions } from "@/lib/sale-returns";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { Decimal, ZERO, sum } from "@/lib/money";
import { invoiceDues } from "@/lib/balances";
import { sqftOf } from "@/lib/entries/lines";
import { visibleEntriesWhere } from "@/lib/entries/access";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams, todayKey } from "@/lib/entries/list-query";
import { buyerLabel } from "@/lib/walk-in";
import { PageHeader } from "@/components/page-header";
import { FilterBar, LinkButton, Pager, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { StatTile, StatusTabs } from "@/components/entries/list-kit";
import { RETAIL_SALES } from "@/lib/features";

const btn = "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700";

export default async function SalesListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const canCreate = hasPermission(session.user.role, "entries:create");
  const canArchive = hasPermission(session.user.role, "history:view_all");
  // Invoices are never deleted: the Admin corrects an approved one in place (or cancels it).
  const canEditApproved = hasPermission(session.user.role, "entries:edit_approved");
  const p = readListParams(await searchParams);
  const customerId = p.raw.customerId;
  const type = p.raw.type === "retail" || p.raw.type === "shop" ? p.raw.type : undefined;

  const base: Prisma.SaleWhereInput = {
    ...visibleEntriesWhere(viewer),
    ...(customerId ? { customerId } : {}),
    ...(type ? { customer: { isWalkIn: type === "retail" } } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q
      ? {
          OR: [
            { invoiceNo: { contains: p.q, mode: "insensitive" } },
            { customer: { name: { contains: p.q, mode: "insensitive" } } },
            { buyerName: { contains: p.q, mode: "insensitive" } },
            { buyerPhone: { contains: p.q } },
            { customer: { phone: { contains: p.q } } },
          ],
        }
      : {}),
  };
  const where: Prisma.SaleWhereInput = { ...base, ...(p.status ? { status: p.status } : {}) };
  const today = await todayKey();

  const [rows, total, approvedRows, counts, customers, currency, todaySales] = await Promise.all([
    prisma.sale.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        customer: { select: { name: true, phone: true, isWalkIn: true } },
        createdBy: { select: { name: true } },
        items: { select: { id: true, quantity: true, priceBasis: true, unitsPerBox: true, sqftPerBox: true } },
      },
    }),
    prisma.sale.count({ where }),
    prisma.sale.findMany({ where: { ...base, status: "APPROVED" }, select: { id: true, total: true, paidAmount: true } }),
    prisma.sale.groupBy({ by: ["status"], where: base, _count: true }),
    prisma.customer.findMany({ where: { deletedAt: null, isWalkIn: false }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    getCurrency(),
    // Today's counter: every approved sale today, whatever the filters.
    prisma.sale.findMany({
      where: { ...visibleEntriesWhere(viewer), status: "APPROVED", ...(await entryDateWhere({ from: today, to: today })) },
      select: { total: true, customer: { select: { isWalkIn: true } } },
    }),
  ]);

  // True remaining due per invoice: after later payments and returns, not just what was paid at sale.
  const [dues, pageDues] = await Promise.all([invoiceDues(prisma, approvedRows), invoiceDues(prisma, rows.filter((r) => r.status === "APPROVED"))]);
  // Approved returns per invoice on this page: what came back (pieces, sq ft) and its value.
  const approvedIds = rows.filter((r) => r.status === "APPROVED").map((r) => r.id);
  const [returnTotals, returnLines] = await Promise.all([
    approvedIds.length
      ? prisma.saleReturn.groupBy({ by: ["saleId"], where: { saleId: { in: approvedIds }, status: "APPROVED" }, _sum: { total: true }, _count: true })
      : Promise.resolve([]),
    approvedIds.length
      ? prisma.saleReturnItem.findMany({
          where: { saleReturn: { saleId: { in: approvedIds }, status: "APPROVED" } },
          select: { saleItemId: true, quantity: true, saleReturn: { select: { saleId: true } } },
        })
      : Promise.resolve([]),
  ]);
  const returnedValue = new Map(returnTotals.map((t) => [t.saleId, { total: t._sum.total ?? ZERO, count: t._count }]));
  // Discounts the Admin gave when the customer paid: the invoice is settled for that much less.
  const paidDiscount = { status: "APPROVED", type: "CUSTOMER_IN", discount: { gt: 0 } } as const;
  const [pageDiscounts, discountsAll] = await Promise.all([
    approvedIds.length
      ? prisma.payment.groupBy({ by: ["saleId"], where: { ...paidDiscount, saleId: { in: approvedIds } }, _sum: { discount: true } })
      : Promise.resolve([]),
    prisma.payment.aggregate({ where: { ...paidDiscount, sale: { ...base, status: "APPROVED" } }, _sum: { discount: true } }),
  ]);
  const discountBySale = new Map(pageDiscounts.map((d) => [d.saleId, d._sum.discount ?? ZERO]));
  // Sales value is net of returns, so goods that came back are not counted as money received.
  const returnsAll = await prisma.saleReturn.aggregate({ where: { status: "APPROVED", sale: { ...base, status: "APPROVED" } }, _sum: { total: true } });
  const salesValue = sum(approvedRows.map((r) => r.total))
    .minus(returnsAll._sum.total ?? ZERO)
    .minus(discountsAll._sum.discount ?? ZERO);
  const outstanding = sum([...dues.values()].filter((d) => d.gt(0)));
  const received = salesValue.minus(outstanding);
  const owingCount = [...dues.values()].filter((d) => d.gt(0)).length;
  const todayLess = await saleDeductions(prisma, { ...visibleEntriesWhere(viewer), status: "APPROVED", ...(await entryDateWhere({ from: today, to: today })) });
  const todayValue = sum(todaySales.map((s) => s.total)).minus(todayLess.returned).minus(todayLess.discount);
  const todayRetail = todaySales.filter((s) => s.customer.isWalkIn).length;
  const pending = counts.find((c) => c.status === ("PENDING" as EntryStatus))?._count ?? 0;
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);
  const filtered = Boolean(p.q || customerId || type || p.status || p.raw.from || p.raw.to);
  const nothingYet = !filtered && counts.length === 0;
  const exportQs = new URLSearchParams(
    Object.entries(p.raw).filter((e): e is [string, string] => Boolean(e[1]) && ["status", "q", "customerId", "type", "from", "to"].includes(e[0]))
  ).toString();
  const exportBtn = "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50";

  return (
    <div>
      <PageHeader
        title="Sales & Invoices"
        description={`${RETAIL_SALES ? "Shop customers and retail buyers." : "Sales to shop customers."} An invoice gets its number and reduces stock when approved.`}
        actions={
          canCreate || canArchive || !nothingYet ? (
            <div className="flex flex-wrap gap-2">
              {!nothingYet && (
                <>
                  <a href={`/api/sales/export?${exportQs ? `${exportQs}&` : ""}format=pdf`} className={exportBtn}>
                    <FileDown className="h-4 w-4" /> PDF
                  </a>
                  <a href={`/api/sales/export${exportQs ? `?${exportQs}` : ""}`} className={exportBtn}>
                    <FileSpreadsheet className="h-4 w-4" /> Excel
                  </a>
                </>
              )}
              {canArchive && (
                <LinkButton href="/sales/archive" variant="secondary">
                  <Archive className="h-4 w-4" /> Archive
                </LinkButton>
              )}
              {canCreate && (
                <LinkButton href="/sales/new">
                  <Plus className="h-4 w-4" /> New sale
                </LinkButton>
              )}
            </div>
          ) : undefined
        }
      />

      {nothingYet ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
            <ReceiptText className="h-6 w-6" />
          </span>
          <h2 className="mt-3 text-base font-semibold text-slate-900">No sales yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            {RETAIL_SALES ? "Sell to a shop customer on their account, or to a retail walk-in buyer paying on the spot." : "Sell to a shop customer on their account."} Each approved sale gets an invoice you can print or send as PDF.
          </p>
          {canCreate && (
            <Link href="/sales/new" className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800">
              <Plus className="h-4 w-4" /> Make the first sale
            </Link>
          )}
        </div>
      ) : (
        <>
          <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile
              label="Today"
              value={money(todayValue)}
              hint={todaySales.length ? `${todaySales.length} invoice${todaySales.length === 1 ? "" : "s"}${todayRetail && RETAIL_SALES ? ` · ${todayRetail} retail` : ""}` : "No sales approved today"}
            />
            <StatTile
              label={filtered ? "Sales value (filtered)" : "Sales value"}
              value={money(salesValue)}
              hint={`${approvedRows.length} approved invoice${approvedRows.length === 1 ? "" : "s"} · received ${money(received)}`}
            />
            <StatTile
              label="Still due"
              value={money(outstanding)}
              hint={owingCount ? `${owingCount} invoice${owingCount === 1 ? "" : "s"} not fully paid` : "Everything is paid"}
              tone={outstanding.gt(0) ? "amber" : "green"}
            />
            <StatTile label="Waiting for approval" value={String(pending)} hint="Not yet counted in stock or sales" tone={pending ? "amber" : undefined} />
          </div>

          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-[18rem] flex-1 [&>nav]:mb-0">
              <StatusTabs path="/sales" raw={p.raw} current={p.status} counts={counts} />
            </div>
            {(RETAIL_SALES || type) && <TypeTabs raw={p.raw} current={type} />}
          </div>

          <FilterBar
            action="/sales"
            values={p.raw}
            statuses={false}
            keep={["type"]}
            search="Invoice no., customer, buyer or phone"
            selects={[{ name: "customerId", label: "Shop customer", options: customers.map((c) => ({ value: c.id, label: c.name })) }]}
          />

          <Table
            head={
              <tr>
                <th className={th}>Date</th>
                <th className={th}>Invoice</th>
                <th className={th}>Customer</th>
                <th className={th}>Quantity</th>
                <th className={`${th} text-right`}>Total</th>
                <th className={`${th} min-w-36`}>Payment</th>
                <th className={th}>Status</th>
                <th className={`${th} w-32 text-right`}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            }
            empty={filtered ? "No sales match these filters." : "No sales yet."}
          >
            {rows.map((r) => {
              const live = r.status === "APPROVED" || r.status === "PENDING";
              const muted = live ? "" : "text-slate-400";
              // Returned goods leave the invoice: quantity and total show what the customer kept.
              const back = returnLines.filter((l) => l.saleReturn.saleId === r.id);
              const retPieces = sum(back.map((l) => l.quantity));
              const retSqft = sum(
                back.flatMap((l) => {
                  const it = r.items.find((i) => i.id === l.saleItemId);
                  return it && it.priceBasis === "SQFT" ? [sqftOf(l.quantity, it.unitsPerBox, it.sqftPerBox)] : [];
                })
              );
              const ret = returnedValue.get(r.id);
              const retTotal = ret?.total ?? ZERO;
              const pieces = sum(r.items.map((i) => i.quantity)).minus(retPieces);
              const sqft = sum(r.items.filter((i) => i.priceBasis === "SQFT").map((i) => sqftOf(i.quantity, i.unitsPerBox, i.sqftPerBox))).minus(retSqft);
              const payDiscount = discountBySale.get(r.id) ?? ZERO;
              const netTotal = r.total.minus(retTotal).minus(payDiscount);
              const due = r.status === "APPROVED" ? (pageDues.get(r.id) ?? ZERO) : null;
              // Money actually received: what is left of the invoice after returns, minus what is still due.
              const paid = due === null ? r.paidAmount : Decimal.max(netTotal.minus(due.gt(0) ? due : ZERO), ZERO);
              const pct = netTotal.gt(0) ? Math.min(100, Math.max(0, paid.div(netTotal).times(100).toNumber())) : 100;
              const fullyReturned = retTotal.gt(0) && r.total.minus(retTotal).lte(0);
              const retail = r.customer.isWalkIn;
              const retailBadge = retail && RETAIL_SALES;
              const phone = retail ? r.buyerPhone : r.customer.phone;
              return (
                <tr key={r.id} className={`hover:bg-slate-50 ${live ? "" : "bg-slate-50/40"}`}>
                  <td className={`${td} whitespace-nowrap ${live ? "text-slate-600" : muted}`}>
                    {formatDate(r.entryDate)}
                    <span className="block text-xs text-slate-400">by {r.createdBy.name}</span>
                  </td>
                  <td className={td}>
                    <Link href={`/sales/${r.id}`} className={`font-mono text-sm font-semibold hover:underline ${live ? "text-indigo-700" : "text-slate-500"}`}>
                      {r.invoiceNo ?? "Draft"}
                    </Link>
                    <span className="block text-xs text-slate-400">
                      {r.items.length} product{r.items.length === 1 ? "" : "s"}
                    </span>
                  </td>
                  <td className={`${td} ${muted}`}>
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${retailBadge ? "bg-sky-50 text-sky-600" : "bg-indigo-50 text-indigo-600"} ${live ? "" : "opacity-60"}`}
                        title={retailBadge ? "Retail (walk-in)" : "Shop customer"}
                      >
                        {retailBadge ? <ShoppingBag className="h-4 w-4" /> : <Store className="h-4 w-4" />}
                      </span>
                      <span className="min-w-0">
                        {retail ? (
                          <span className={`font-medium ${live ? "text-slate-800" : ""}`}>{buyerLabel(r)}</span>
                        ) : (
                          <Link href={`/customers/${r.customerId}`} className={`font-medium hover:text-indigo-700 hover:underline ${live ? "text-slate-800" : ""}`}>
                            {r.customer.name}
                          </Link>
                        )}
                        <span className="block text-xs text-slate-400">
                          {/* An old retail sale (retail switched off) is not a shop customer: show only its phone. */}
                          {[retailBadge ? "Retail" : retail ? null : "Shop", phone].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                    </div>
                  </td>
                  <td className={`${td} whitespace-nowrap ${muted}`}>
                    {sqft.gt(0) ? (
                      <>
                        <span className={live ? "font-medium text-slate-800" : ""}>{sqft.toDecimalPlaces(2).toNumber().toLocaleString("en-US")} sq ft</span>
                        <span className="block text-xs text-slate-400">{pieces.toNumber().toLocaleString("en-US")} pcs</span>
                      </>
                    ) : (
                      <span className={live ? "font-medium text-slate-800" : ""}>{pieces.toNumber().toLocaleString("en-US")} pcs</span>
                    )}
                  </td>
                  <td className={`${tdNum} font-semibold ${live ? "text-slate-900" : muted}`}>
                    {money(netTotal)}
                    {!r.discount.isZero() && <span className="block text-xs font-normal text-slate-400">less {money(r.discount)}</span>}
                    {payDiscount.gt(0) && <span className="block text-xs font-normal text-amber-700">after {money(payDiscount)} discount</span>}
                  </td>
                  <td className={td}>
                    {!live ? (
                      <span className="text-slate-300">—</span>
                    ) : fullyReturned ? (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">Fully returned</span>
                    ) : due !== null && due.lte(0) ? (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700">Paid</span>
                    ) : paid.lte(0) ? (
                      // Nothing received yet: no percentage or bar, just what is owed.
                      <span className="text-xs font-semibold text-amber-700">{money(due ?? netTotal.minus(r.paidAmount))} due</span>
                    ) : (
                      <div>
                        <div className="flex items-baseline justify-between gap-2 text-xs">
                          <span className="font-semibold text-amber-700">{money(due ?? r.total.minus(r.paidAmount))} due</span>
                          <span className="text-slate-400">{Math.round(pct)}%</span>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    )}
                  </td>
                  <td className={td}>
                    <StatusBadge status={r.status} />
                  </td>
                  <td className={`${td} py-2`}>
                    <div className="flex items-center justify-end gap-1.5">
                      <Link href={`/sales/${r.id}`} className={btn} title="View" aria-label={`View ${r.invoiceNo ?? "sale"}`}>
                        <Eye className="h-4 w-4" />
                      </Link>
                      {r.invoiceNo && (
                        <>
                          <Link href={`/sales/${r.id}/invoice`} className={btn} title="Print invoice" aria-label={`Print invoice ${r.invoiceNo}`}>
                            <Printer className="h-4 w-4" />
                          </Link>
                          <a href={`/api/sales/${r.id}/invoice-pdf`} className={btn} title="Download PDF" aria-label={`Download invoice ${r.invoiceNo} as PDF`}>
                            <FileDown className="h-4 w-4" />
                          </a>
                        </>
                      )}
                      {canCreate && r.status === "APPROVED" && (
                        <Link href={`/returns/new?saleId=${r.id}`} className={btn} title="Return goods" aria-label={`Return goods from ${r.invoiceNo ?? "invoice"}`}>
                          <RotateCcw className="h-4 w-4" />
                        </Link>
                      )}
                      {canEditApproved && r.status === "APPROVED" && (
                        <Link href={`/sales/new?edit=${r.id}`} className={btn} title="Edit invoice" aria-label={`Edit invoice ${r.invoiceNo ?? ""}`}>
                          <Pencil className="h-4 w-4" />
                        </Link>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
          <Pager page={p.page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => pageHref("/sales", p.raw, n)} />
        </>
      )}
    </div>
  );
}

/** All / Shop / Retail switch; keeps the other filters. */
function TypeTabs({ raw, current }: { raw: Record<string, string | undefined>; current?: "shop" | "retail" }) {
  const hrefFor = (t?: string) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(raw)) if (v && k !== "type" && k !== "page" && !(t === "retail" && k === "customerId")) q.set(k, v);
    if (t) q.set("type", t);
    const qs = q.toString();
    return `/sales${qs ? `?${qs}` : ""}`;
  };
  const tabs = [
    { key: undefined, label: "All sales", icon: null },
    { key: "shop", label: "Shop", icon: Store },
    { key: "retail", label: "Retail", icon: ShoppingBag },
  ] as const;
  return (
    <nav className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-2xs" aria-label="Filter by sale type">
      {tabs.map((t) => {
        const active = current === t.key;
        return (
          <Link
            key={t.label}
            href={hrefFor(t.key)}
            aria-current={active ? "page" : undefined}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ${active ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
          >
            {t.icon && <t.icon className="h-4 w-4" />}
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
