import Link from "next/link";
import { AlertTriangle, ArrowUpDown, Banknote, FileDown, FileSpreadsheet, Layers, PackagePlus, Phone, Search, ShoppingBag, Users, Wallet } from "lucide-react";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO, sum } from "@/lib/money";
import { customerBalances, supplierBalances } from "@/lib/finance";
import { customerLedger, supplierLedger } from "@/lib/party-ledger";
import { hasSqftSize, sqftOf } from "@/lib/entries/lines";
import type { Decimal } from "@/lib/money";
import { PageHeader } from "@/components/page-header";
import { Card, DetailRow, LinkButton, Stat, Table, td, tdNum, th } from "@/components/entries/ui";
import { ArchivePartyButton, PartyEditor } from "./party-editor";
import { companyFormValues } from "@/lib/company-values";

type Kind = "supplier" | "customer";

const TEXT = {
  customer: { title: "Customers", base: "/customers", balance: "Due", desc: "Customer dues are computed from approved invoices, payments and returns." },
  supplier: { title: "Suppliers", base: "/suppliers", balance: "Payable", desc: "Supplier payables are computed from approved stock-in and payments." },
} as const;

async function balancesFor(kind: Kind, ids?: string[]) {
  if (kind === "customer") {
    const m = await customerBalances(ids);
    return new Map([...m].map(([id, b]) => [id, b.due]));
  }
  const m = await supplierBalances(ids);
  return new Map([...m].map(([id, b]) => [id, b.payable]));
}

type Bought = { sqft: Decimal; pcs: Decimal };

/**
 * What each customer has bought: sq ft for items with a size, pieces for the rest. Approved sales
 * minus approved returns, from the quantities saved on each line.
 */
async function boughtByCustomer(ids: string[]): Promise<Map<string, Bought>> {
  const [sold, returned] = await Promise.all([
    prisma.saleItem.findMany({
      where: { sale: { status: "APPROVED", customerId: { in: ids } } },
      select: { quantity: true, unitsPerBox: true, sqftPerBox: true, sale: { select: { customerId: true } } },
    }),
    prisma.saleReturnItem.findMany({
      where: { saleReturn: { status: "APPROVED", customerId: { in: ids } } },
      select: { quantity: true, saleItem: { select: { unitsPerBox: true, sqftPerBox: true } }, saleReturn: { select: { customerId: true } } },
    }),
  ]);
  const out = new Map<string, Bought>();
  const add = (id: string, qty: Decimal, unitsPerBox: Decimal, sqftPerBox: Decimal, sign: 1 | -1) => {
    const b = out.get(id) ?? { sqft: ZERO, pcs: ZERO };
    const q = sign === 1 ? qty : qty.negated();
    if (hasSqftSize(unitsPerBox, sqftPerBox)) b.sqft = b.sqft.plus(sqftOf(q, unitsPerBox, sqftPerBox));
    else b.pcs = b.pcs.plus(q);
    out.set(id, b);
  };
  for (const i of sold) add(i.sale.customerId, i.quantity, i.unitsPerBox, i.sqftPerBox, 1);
  for (const r of returned) add(r.saleReturn.customerId, r.quantity, r.saleItem.unitsPerBox, r.saleItem.sqftPerBox, -1);
  return out;
}

const qtyText = (x: Decimal) => x.toDecimalPlaces(2).toNumber().toLocaleString("en-US");

/** Customers: every role sees dues. Suppliers: amounts only for cost viewers. */
function canSeeAmounts(kind: Kind, role: Parameters<typeof hasPermission>[0]) {
  return kind === "customer" || hasPermission(role, "catalog:view_cost");
}

const SHOWS = ["active", "owing", "archived"] as const;
type Show = (typeof SHOWS)[number];

/** "Rahim Traders" -> "RT" */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "?") + (words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "")).toUpperCase();
}

const SORTS = {
  name: "Name (A–Z)",
  due: "Biggest due",
  bought: "Most bought",
  recent: "Latest sale",
} as const;
type Sort = keyof typeof SORTS;

/** Avatar colours by state: owes (amber), in credit (green), paid up (indigo), archived (grey). */
function avatarTone(due: number, gone: boolean) {
  if (gone) return "bg-slate-100 text-slate-500";
  if (due > 0) return "bg-amber-100 text-amber-800";
  if (due < 0) return "bg-emerald-100 text-emerald-800";
  return "bg-indigo-50 text-indigo-700";
}

/** One summary figure at the top of the list. */
function SummaryTile({ icon: Icon, label, value, hint, tone }: { icon: typeof Users; label: string; value: string; hint?: string; tone?: "amber" | "green" | "indigo" }) {
  const ring = tone === "amber" ? "bg-amber-50 text-amber-700" : tone === "green" ? "bg-emerald-50 text-emerald-700" : tone === "indigo" ? "bg-indigo-50 text-indigo-700" : "bg-slate-100 text-slate-600";
  const color = tone === "amber" ? "text-amber-700" : tone === "green" ? "text-emerald-700" : tone === "indigo" ? "text-indigo-700" : "text-slate-900";
  return (
    <div className="flex min-w-0 items-start gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs sm:p-4">
      <span className={`hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg sm:flex ${ring}`}>
        <Icon className="h-5 w-5" />
      </span>
      <div className="min-w-0">
        <p className="truncate text-xs font-medium text-slate-500">{label}</p>
        <p className={`mt-0.5 truncate text-lg font-bold tabular-nums sm:text-xl ${color}`}>{value}</p>
        {hint && <p className="truncate text-xs text-slate-500">{hint}</p>}
      </div>
    </div>
  );
}

export async function PartyListPage({ kind, searchParams }: { kind: Kind; searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const sp = await searchParams;
  const q = sp.q?.trim() ?? "";
  const show: Show = (SHOWS as readonly string[]).includes(sp.show ?? "") ? (sp.show as Show) : "active";
  const t = TEXT[kind];
  const isCustomer = kind === "customer";
  // Suppliers keep the two original sorts; customers also sort by what they bought and when.
  const sortKeys: Sort[] = isCustomer ? ["name", "due", "bought", "recent"] : ["name", "due"];
  const sort: Sort = (sortKeys as string[]).includes(sp.sort ?? "") ? (sp.sort as Sort) : "name";
  const word = isCustomer ? "customer" : "supplier";
  const amounts = canSeeAmounts(kind, session.user.role);
  const canManage = hasPermission(session.user.role, "parties:manage");
  const canCreate = isCustomer ? hasPermission(session.user.role, "customers:create") : canManage;
  const canEnter = hasPermission(session.user.role, "entries:create");

  // Everyone, once: the tab counts, totals and filters are all worked out from this list.
  const rows = isCustomer
    ? await prisma.customer.findMany({ where: { isWalkIn: false }, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true, address: true, approvalStatus: true, deletedAt: true } })
    : await prisma.supplier.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, phone: true, address: true, deletedAt: true } });
  const ids = rows.map((r) => r.id);
  const [balances, currency, activity, bought] = await Promise.all([
    amounts ? balancesFor(kind, ids) : Promise.resolve(new Map()),
    getCurrency(),
    isCustomer
      ? prisma.sale.groupBy({ by: ["customerId"], where: { status: "APPROVED", customerId: { in: ids } }, _count: true, _max: { entryDate: true } })
      : prisma.stockIn.groupBy({ by: ["supplierId"], where: { status: "APPROVED", supplierId: { in: ids } }, _count: true, _max: { entryDate: true } }),
    isCustomer ? boughtByCustomer(ids) : Promise.resolve(new Map<string, Bought>()),
  ]);
  const last = new Map<string, { count: number; date: Date | null }>(
    (activity as Array<{ customerId?: string; supplierId?: string; _count: number; _max: { entryDate: Date | null } }>).map((a) => [(a.customerId ?? a.supplierId)!, { count: a._count, date: a._max.entryDate }])
  );
  const all = rows.map((r) => ({ ...r, balance: (balances.get(r.id) as typeof ZERO | undefined) ?? ZERO, activity: last.get(r.id), bought: bought.get(r.id) }));

  const active = all.filter((r) => !r.deletedAt);
  // Archiving hides a party from pick lists, but money still owed counts (matches the dashboard).
  const owing = all.filter((r) => r.balance.gt(0));
  const owingArchived = owing.filter((r) => r.deletedAt).length;
  const archived = all.filter((r) => r.deletedAt);
  const needle = q.toLowerCase();
  let list = (show === "archived" ? archived : show === "owing" ? owing : active).filter(
    (r) => !needle || r.name.toLowerCase().includes(needle) || (r.phone ?? "").includes(q)
  );
  const boughtSqft = (r: (typeof all)[number]) => r.bought?.sqft ?? ZERO;
  if (sort === "due") list = [...list].sort((a, b) => b.balance.comparedTo(a.balance) || a.name.localeCompare(b.name));
  if (sort === "bought") list = [...list].sort((a, b) => boughtSqft(b).comparedTo(boughtSqft(a)) || a.name.localeCompare(b.name));
  if (sort === "recent") list = [...list].sort((a, b) => (b.activity?.date?.getTime() ?? 0) - (a.activity?.date?.getTime() ?? 0) || a.name.localeCompare(b.name));

  const totalDue = sum(owing.map((r) => r.balance));
  const biggest = [...owing].sort((a, b) => b.balance.comparedTo(a.balance))[0];
  const maxDue = Math.max(0, ...list.map((r) => r.balance.toNumber()));
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);
  const totalSqft = sum(all.map(boughtSqft));
  const listDue = sum(list.map((r) => (r.balance.gt(0) ? r.balance : ZERO)));
  const listSqft = sum(list.map(boughtSqft));
  const listPcs = sum(list.map((r) => r.bought?.pcs ?? ZERO));
  const boughtTotal = [listSqft.gt(0) ? `${qtyText(listSqft)} sq ft` : null, listPcs.gt(0) ? `${qtyText(listPcs)} pcs` : null].filter(Boolean).join(" + ") || "—";

  const href = (over: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { q: q || undefined, show: show === "active" ? undefined : show, sort: sort === "name" ? undefined : sort, ...over };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `${t.base}?${s}` : t.base;
  };
  const tabs: Array<{ key: Show; label: string; count: number }> = [
    { key: "active", label: "All", count: active.length },
    ...(amounts ? [{ key: "owing" as Show, label: `With ${t.balance.toLowerCase()}`, count: owing.length }] : []),
    { key: "archived", label: "Archived", count: archived.length },
  ];
  const filtered = Boolean(q) || show !== "active";
  // Customers only: PDF / Excel of this list with the same tab, search and sort.
  const exportable = isCustomer && all.length > 0;
  const exportQs = new URLSearchParams(Object.entries({ q: q || undefined, show: show === "active" ? undefined : show, sort: sort === "due" ? sort : undefined }).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  const exportBtn = "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50";

  /** "Owes" / "In credit" / "Paid up" next to the amount. */
  const dueState = (due: number) =>
    due > 0
      ? { label: isCustomer ? "Owes" : "To pay", cls: "bg-amber-50 text-amber-800 ring-amber-200" }
      : due < 0
        ? { label: isCustomer ? "In credit" : "Advance", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200" }
        : { label: "Paid up", cls: "bg-slate-50 text-slate-500 ring-slate-200" };
  const lastLabel = (r: (typeof all)[number]) =>
    r.activity?.date
      ? `${formatDate(r.activity.date)} · ${r.activity.count} ${isCustomer ? (r.activity.count === 1 ? "invoice" : "invoices") : r.activity.count === 1 ? "delivery" : "deliveries"}`
      : isCustomer
        ? "No sales yet"
        : "No deliveries yet";
  const actionBtn = "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition";
  const actions = (r: (typeof all)[number]) =>
    canEnter && !r.deletedAt ? (
      <span className="flex gap-1.5">
        <Link
          href={isCustomer ? `/sales/new?customerId=${r.id}` : "/stock-in/new"}
          aria-label={isCustomer ? `New sale for ${r.name}` : "New stock in"}
          className={`${actionBtn} border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700`}
        >
          {isCustomer ? <ShoppingBag className="h-3.5 w-3.5" /> : <PackagePlus className="h-3.5 w-3.5" />}
          {isCustomer ? "Sell" : "Stock in"}
        </Link>
        <Link
          href={`/payments/new?type=${isCustomer ? "CUSTOMER_IN" : "SUPPLIER_OUT"}&partyId=${r.id}`}
          aria-label={isCustomer ? `Receive payment from ${r.name}` : `Pay ${r.name}`}
          className={`${actionBtn} border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700`}
        >
          <Banknote className="h-3.5 w-3.5" />
          {isCustomer ? "Receive" : "Pay"}
        </Link>
      </span>
    ) : null;
  const badges = (r: (typeof all)[number]) => (
    <>
      {"approvalStatus" in r && r.approvalStatus === "PENDING" && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Awaiting approval</span>}
      {r.deletedAt && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">Archived</span>}
    </>
  );
  const boughtCell = (r: (typeof all)[number]) =>
    r.bought && (r.bought.sqft.gt(0) || r.bought.pcs.gt(0)) ? (
      <>
        {r.bought.sqft.gt(0) && <span className="block font-semibold text-indigo-700">{qtyText(r.bought.sqft)} sq ft</span>}
        {r.bought.pcs.gt(0) && <span className={r.bought.sqft.gt(0) ? "block text-xs text-slate-500" : "block font-semibold text-slate-700"}>{r.bought.sqft.gt(0) ? "+ " : ""}{qtyText(r.bought.pcs)} pcs</span>}
      </>
    ) : (
      <span className="text-xs text-slate-400">—</span>
    );

  return (
    <div className="max-w-6xl">
      <PageHeader
        title={isCustomer ? "Customers & Dues" : t.title}
        description={isCustomer ? "Shops that buy from you, what they bought and what they still owe." : t.desc}
        actions={
          canCreate || exportable ? (
            <div className="flex flex-wrap gap-2">
              {exportable && (
                <>
                  <a href={`/api/customers/export?${exportQs ? `${exportQs}&` : ""}format=pdf`} className={exportBtn}>
                    <FileDown className="h-4 w-4" /> PDF
                  </a>
                  <a href={`/api/customers/export${exportQs ? `?${exportQs}` : ""}`} className={exportBtn}>
                    <FileSpreadsheet className="h-4 w-4" /> Excel
                  </a>
                </>
              )}
              {canCreate && <PartyEditor kind={kind} allowOpeningBalance={canManage} currency={currency} />}
            </div>
          ) : undefined
        }
      />

      {amounts && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <SummaryTile icon={Wallet} label={`Total ${t.balance.toLowerCase()}`} value={money(totalDue)} hint={owing.length ? `${owing.length} ${owing.length === 1 ? word : t.title.toLowerCase()} owe${owing.length === 1 && isCustomer ? "s" : ""}${owingArchived ? ` (incl. ${owingArchived} archived)` : ""}` : isCustomer ? "Nobody owes anything" : "Nothing to pay"} tone={totalDue.gt(0) ? "amber" : "green"} />
          <SummaryTile icon={AlertTriangle} label={`Largest ${t.balance.toLowerCase()}`} value={biggest ? money(biggest.balance) : money(0)} hint={biggest ? biggest.name : "—"} />
          <SummaryTile icon={Users} label={isCustomer ? "Customers" : "Suppliers"} value={String(active.length)} hint={archived.length ? `${archived.length} archived` : "All active"} />
          {isCustomer ? (
            <SummaryTile icon={Layers} label="Bought (sq ft)" value={`${qtyText(totalSqft)} sq ft`} hint="Approved sales, less returns" tone="indigo" />
          ) : (
            <SummaryTile icon={PackagePlus} label="Deliveries" value={String(all.reduce((a, r) => a + (r.activity?.count ?? 0), 0))} hint="Approved stock in" />
          )}
        </div>
      )}

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        {/* Tabs, search and sort */}
        <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
          <nav className="-mx-1 flex gap-1 overflow-x-auto px-1" aria-label="Filter">
            {tabs.map((tab) => {
              const on = show === tab.key;
              return (
                <Link
                  key={tab.key}
                  href={href({ show: tab.key === "active" ? undefined : tab.key })}
                  aria-current={on ? "page" : undefined}
                  className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition ${on ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
                >
                  {tab.label}
                  <span className={`rounded-full px-1.5 text-xs tabular-nums ${on ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"}`}>{tab.count}</span>
                </Link>
              );
            })}
          </nav>
          <form method="GET" action={t.base} className="flex flex-wrap items-center gap-2">
            {show !== "active" && <input type="hidden" name="show" value={show} />}
            <div className="relative w-full min-w-0 sm:w-auto sm:flex-none">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                name="q"
                type="search"
                defaultValue={q}
                placeholder="Search name or phone"
                className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 sm:w-60"
              />
            </div>
            <label className="flex flex-1 items-center gap-2 text-sm text-slate-500 sm:flex-none">
              <ArrowUpDown className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">Sort by</span>
              <select
                name="sort"
                defaultValue={sort}
                className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-2.5 pr-8 text-sm text-slate-700 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
              >
                {sortKeys.map((k) => (
                  <option key={k} value={k}>
                    {k === "recent" && !isCustomer ? "Latest delivery" : SORTS[k]}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800">
              Apply
            </button>
            {(filtered || sort !== "name") && (
              <Link href={t.base} className="rounded-lg px-2 py-1.5 text-sm text-slate-500 hover:text-slate-800">
                Clear
              </Link>
            )}
          </form>
        </div>

        {list.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <Users className="h-6 w-6" />
            </span>
            <p className="mt-3 font-medium text-slate-800">{filtered ? `No ${t.title.toLowerCase()} match` : `No ${t.title.toLowerCase()} yet`}</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-slate-500">
              {filtered ? "Try a different name or phone number, or clear the filter." : `Add your first ${word} to start selling and tracking what is owed.`}
            </p>
            {!filtered && canCreate && (
              <div className="mt-4 flex justify-center">
                <PartyEditor kind={kind} allowOpeningBalance={canManage} currency={currency} />
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Phones: one card per party. */}
            <ul className="divide-y divide-slate-100 md:hidden">
              {list.map((r) => {
                const due = r.balance.toNumber();
                const gone = Boolean(r.deletedAt);
                const state = dueState(due);
                return (
                  <li key={r.id} className={`px-4 py-3.5 ${gone ? "opacity-70" : ""}`}>
                    <div className="flex items-start gap-3">
                      <Link href={`${t.base}/${r.id}`} className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${avatarTone(due, gone)}`}>
                        {initials(r.name)}
                      </Link>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <Link href={`${t.base}/${r.id}`} className="min-w-0">
                            <span className="block truncate font-semibold text-slate-900">{r.name}</span>
                            <span className="flex flex-wrap gap-1">{badges(r)}</span>
                          </Link>
                          {amounts && (
                            <span className="shrink-0 text-right">
                              <span className={`block font-bold tabular-nums ${due > 0 ? "text-amber-700" : due < 0 ? "text-emerald-700" : "text-slate-400"}`}>{money(r.balance.abs())}</span>
                              <span className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${state.cls}`}>{state.label}</span>
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                          {r.phone && (
                            <a href={`tel:${r.phone}`} className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-indigo-700">
                              <Phone className="h-3.5 w-3.5" /> {r.phone}
                            </a>
                          )}
                          {isCustomer && r.bought?.sqft.gt(0) && <span className="font-semibold text-indigo-700">{qtyText(r.bought.sqft)} sq ft bought</span>}
                          <span>{lastLabel(r)}</span>
                        </div>
                        {actions(r) && <div className="mt-2.5">{actions(r)}</div>}
                      </div>
                    </div>
                  </li>
                );
              })}
              {amounts && (
                <li className="flex items-center justify-between bg-slate-50 px-4 py-3 text-sm">
                  <span className="font-medium text-slate-600">
                    {list.length} {list.length === 1 ? word : t.title.toLowerCase()}
                    {isCustomer && <span className="block text-xs font-semibold text-indigo-700">{boughtTotal}</span>}
                  </span>
                  <span className="font-bold tabular-nums text-slate-900">{money(listDue)}</span>
                </li>
              )}
            </ul>

            {/* Tablets and up: a table. */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">{isCustomer ? "Customer" : "Supplier"}</th>
                    <th className="px-4 py-2.5">Phone</th>
                    <th className="hidden px-4 py-2.5 lg:table-cell">{isCustomer ? "Last sale" : "Last delivery"}</th>
                    {isCustomer && <th className="px-4 py-2.5 text-right">Bought</th>}
                    {amounts && <th className="px-4 py-2.5 text-right">{t.balance}</th>}
                    {canEnter && <th className="px-4 py-2.5"><span className="sr-only">Actions</span></th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {list.map((r) => {
                    const due = r.balance.toNumber();
                    const gone = Boolean(r.deletedAt);
                    const state = dueState(due);
                    return (
                      <tr key={r.id} className={`group hover:bg-slate-50/70 ${gone ? "opacity-70" : ""}`}>
                        <td className="px-4 py-3">
                          <Link href={`${t.base}/${r.id}`} className="flex items-center gap-3">
                            <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${avatarTone(due, gone)}`}>{initials(r.name)}</span>
                            <span className="min-w-0">
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-slate-900 group-hover:text-indigo-700">{r.name}</span>
                                {badges(r)}
                              </span>
                              {r.address && <span className="block max-w-xs truncate text-xs text-slate-500">{r.address}</span>}
                            </span>
                          </Link>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          {r.phone ? (
                            <a href={`tel:${r.phone}`} className="inline-flex items-center gap-1.5 text-slate-700 hover:text-indigo-700">
                              <Phone className="h-3.5 w-3.5 text-slate-400" /> {r.phone}
                            </a>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="hidden px-4 py-3 lg:table-cell">
                          {r.activity?.date ? (
                            <>
                              <span className="block text-slate-700">{formatDate(r.activity.date)}</span>
                              <span className="block text-xs text-slate-400">
                                {r.activity.count} {isCustomer ? (r.activity.count === 1 ? "invoice" : "invoices") : r.activity.count === 1 ? "delivery" : "deliveries"}
                              </span>
                            </>
                          ) : (
                            <span className="text-xs text-slate-400">{isCustomer ? "No sales yet" : "No deliveries yet"}</span>
                          )}
                        </td>
                        {isCustomer && <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{boughtCell(r)}</td>}
                        {amounts && (
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                            <span className={`block font-semibold ${due > 0 ? "text-amber-700" : due < 0 ? "text-emerald-700" : "text-slate-400"}`}>{money(r.balance.abs())}</span>
                            {due > 0 ? (
                              <span className="ml-auto mt-1 block h-1 w-24 overflow-hidden rounded-full bg-slate-100" title={state.label}>
                                <span className="block h-full rounded-full bg-amber-400" style={{ width: `${Math.max(6, Math.round((due / maxDue) * 100))}%` }} />
                              </span>
                            ) : (
                              <span className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${state.cls}`}>{state.label}</span>
                            )}
                          </td>
                        )}
                        {canEnter && <td className="px-4 py-3"><span className="flex justify-end">{actions(r)}</span></td>}
                      </tr>
                    );
                  })}
                </tbody>
                {amounts && (
                  <tfoot className="border-t border-slate-200 bg-slate-50 text-sm">
                    <tr>
                      <td className="px-4 py-2.5 font-medium text-slate-600" colSpan={2}>
                        {list.length} {list.length === 1 ? word : t.title.toLowerCase()}
                      </td>
                      <td className="hidden lg:table-cell"></td>
                      {isCustomer && <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums text-indigo-700">{boughtTotal}</td>}
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-slate-900">{money(listDue)}</td>
                      {canEnter && <td></td>}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export async function PartyDetailPage({ kind, params }: { kind: Kind; params: Promise<{ id: string }> }) {
  const session = await requirePagePermission("catalog:view");
  const { id } = await params;
  const t = TEXT[kind];
  const party =
    kind === "customer" ? await prisma.customer.findUnique({ where: { id } }) : await prisma.supplier.findUnique({ where: { id } });
  if (!party) notFound();
  const amounts = canSeeAmounts(kind, session.user.role);
  const currency = await getCurrency();
  const rows = amounts ? (kind === "customer" ? await customerLedger(id, party.openingBalance) : await supplierLedger(id, party.openingBalance)) : [];
  const balance = rows.length ? rows[rows.length - 1].balance : party.openingBalance;
  const canManage = hasPermission(session.user.role, "parties:manage");
  const canEnter = hasPermission(session.user.role, "entries:create");
  const archived = Boolean(party.deletedAt);

  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader
        back={{ href: kind === "customer" ? "/customers" : "/company", label: kind === "customer" ? "Back to Customers" : "Back to Company Account" }}
        title={party.name}
        description={`${kind === "customer" ? "Customer" : "Supplier"}${archived ? " · archived" : ""}`}
        actions={
          <>
            {canEnter && !archived && kind === "customer" && (
              <>
                <LinkButton href={`/sales/new?customerId=${party.id}`} variant="secondary">
                  New sale
                </LinkButton>
                <LinkButton href={`/payments/new?type=CUSTOMER_IN&partyId=${party.id}`} variant="secondary">
                  Receive payment
                </LinkButton>
              </>
            )}
            {canEnter && !archived && kind === "supplier" && (
              <LinkButton href={`/payments/new?type=SUPPLIER_OUT&partyId=${party.id}`} variant="secondary">
                Pay supplier
              </LinkButton>
            )}
            {canManage && !archived && (
              <PartyEditor
                kind={kind}
                id={party.id}
                allowOpeningBalance
                currency={currency}
                initial={
                  "creditLimit" in party
                    ? companyFormValues(party)
                    : {
                        name: party.name,
                        phone: party.phone ?? "",
                        address: party.address ?? "",
                        note: party.note ?? "",
                        openingBalance: party.openingBalance.isZero() ? "" : party.openingBalance.abs().toFixed(2),
                        openingAdvance: party.openingBalance.isNegative(),
                      }
                }
              />
            )}
            {canManage && <ArchivePartyButton kind={kind} id={party.id} archived={archived} />}
          </>
        }
      />
      <div className="grid gap-5 md:grid-cols-3">
        <Card title="Details" className="md:col-span-1">
          <dl>
            <DetailRow label="Phone">{party.phone ?? "—"}</DetailRow>
            <DetailRow label="Address">{party.address ?? "—"}</DetailRow>
            {party.note && <DetailRow label="Note">{party.note}</DetailRow>}
            {amounts && <DetailRow label="Opening balance">{party.openingBalance.lt(0) ? `${formatCurrency(party.openingBalance.negated(), currency)} advance` : formatCurrency(party.openingBalance, currency)}</DetailRow>}
          </dl>
        </Card>
        {amounts && (
          <div className="md:col-span-2">
            <Stat label={`Current ${t.balance.toLowerCase()}`} value={formatCurrency(balance, currency)} tone={balance.gt(0) ? "amber" : "green"} />
          </div>
        )}
      </div>
      {amounts ? (
        <Table
          head={
            <tr>
              <th className={th}>Date</th>
              <th className={th}>Entry</th>
              <th className={`${th} text-right`}>{kind === "customer" ? "Charged" : "Purchased"}</th>
              <th className={`${th} text-right`}>{kind === "customer" ? "Received / credited" : "Paid"}</th>
              <th className={`${th} text-right`}>Balance</th>
            </tr>
          }
          empty="No approved entries yet."
        >
          <tr className="bg-slate-50">
            <td className={td}></td>
            <td className={td}>Opening balance</td>
            <td className={tdNum}></td>
            <td className={tdNum}></td>
            <td className={tdNum}>{party.openingBalance.lt(0) ? `${formatCurrency(party.openingBalance.negated(), currency)} advance` : formatCurrency(party.openingBalance, currency)}</td>
          </tr>
          {rows.map((r, i) => (
            <tr key={i}>
              <td className={td}>{formatDate(r.date)}</td>
              <td className={td}>
                {r.href ? (
                  <Link href={r.href} className="text-indigo-700 hover:underline">
                    {r.label}
                  </Link>
                ) : (
                  r.label
                )}
              </td>
              <td className={tdNum}>{r.debit.isZero() ? "" : formatCurrency(r.debit, currency)}</td>
              <td className={tdNum}>{r.credit.isZero() ? "" : formatCurrency(r.credit, currency)}</td>
              <td className={tdNum}>{formatCurrency(r.balance, currency)}</td>
            </tr>
          ))}
        </Table>
      ) : (
        <p className="text-sm text-slate-500">Supplier balances are visible to the Admin and Shareholders only.</p>
      )}
    </div>
  );
}
