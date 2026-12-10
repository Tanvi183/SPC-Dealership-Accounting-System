import Link from "next/link";
import { ArrowDown, Banknote, FileDown, FileSpreadsheet, PackagePlus, Search, ShoppingBag, Users } from "lucide-react";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO, sum } from "@/lib/money";
import { customerBalances, supplierBalances } from "@/lib/finance";
import { customerLedger, supplierLedger } from "@/lib/party-ledger";
import { PageHeader } from "@/components/page-header";
import { Card, DetailRow, LinkButton, Stat, Table, td, tdNum, th } from "@/components/entries/ui";
import { StatTile } from "@/components/entries/list-kit";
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

export async function PartyListPage({ kind, searchParams }: { kind: Kind; searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const sp = await searchParams;
  const q = sp.q?.trim() ?? "";
  const show: Show = (SHOWS as readonly string[]).includes(sp.show ?? "") ? (sp.show as Show) : "active";
  const sort = sp.sort === "due" ? "due" : "name";
  const t = TEXT[kind];
  const word = kind === "customer" ? "customer" : "supplier";
  const amounts = canSeeAmounts(kind, session.user.role);
  const canManage = hasPermission(session.user.role, "parties:manage");
  const canCreate = kind === "customer" ? hasPermission(session.user.role, "customers:create") : canManage;
  const canEnter = hasPermission(session.user.role, "entries:create");

  // Everyone, once: the tab counts, totals and filters are all worked out from this list.
  const rows =
    kind === "customer"
      ? await prisma.customer.findMany({ where: { isWalkIn: false }, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true, address: true, approvalStatus: true, deletedAt: true } })
      : await prisma.supplier.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, phone: true, address: true, deletedAt: true } });
  const ids = rows.map((r) => r.id);
  const [balances, currency, activity] = await Promise.all([
    amounts ? balancesFor(kind, ids) : Promise.resolve(new Map()),
    getCurrency(),
    kind === "customer"
      ? prisma.sale.groupBy({ by: ["customerId"], where: { status: "APPROVED", customerId: { in: ids } }, _count: true, _max: { entryDate: true } })
      : prisma.stockIn.groupBy({ by: ["supplierId"], where: { status: "APPROVED", supplierId: { in: ids } }, _count: true, _max: { entryDate: true } }),
  ]);
  const last = new Map<string, { count: number; date: Date | null }>(
    (activity as Array<{ customerId?: string; supplierId?: string; _count: number; _max: { entryDate: Date | null } }>).map((a) => [(a.customerId ?? a.supplierId)!, { count: a._count, date: a._max.entryDate }])
  );
  const all = rows.map((r) => ({ ...r, balance: (balances.get(r.id) as typeof ZERO | undefined) ?? ZERO, activity: last.get(r.id) }));

  const active = all.filter((r) => !r.deletedAt);
  // Archiving hides a party from pick lists, but money still owed counts (matches the dashboard).
  const owing = all.filter((r) => r.balance.gt(0));
  const owingArchived = owing.filter((r) => r.deletedAt).length;
  const archived = all.filter((r) => r.deletedAt);
  const needle = q.toLowerCase();
  let list = (show === "archived" ? archived : show === "owing" ? owing : active).filter(
    (r) => !needle || r.name.toLowerCase().includes(needle) || (r.phone ?? "").includes(q)
  );
  if (sort === "due") list = [...list].sort((a, b) => b.balance.comparedTo(a.balance) || a.name.localeCompare(b.name));

  const totalDue = sum(owing.map((r) => r.balance));
  const biggest = [...owing].sort((a, b) => b.balance.comparedTo(a.balance))[0];
  const maxDue = Math.max(0, ...list.map((r) => r.balance.toNumber()));
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);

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
  const exportable = kind === "customer" && all.length > 0;
  const exportQs = new URLSearchParams(Object.entries({ q: q || undefined, show: show === "active" ? undefined : show, sort: sort === "name" ? undefined : sort }).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  const exportBtn = "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50";

  return (
    <div className="max-w-6xl">
      <PageHeader
        title={t.title}
        description={t.desc}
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
        <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label={`Active ${t.title.toLowerCase()}`} value={String(active.length)} hint={archived.length ? `${archived.length} archived` : undefined} />
          <StatTile label={`Total ${t.balance.toLowerCase()}`} value={money(totalDue)} hint={kind === "customer" ? "Owed to you" : "You owe"} tone={totalDue.gt(0) ? "amber" : "green"} />
          <StatTile label={`With ${t.balance.toLowerCase()}`} value={String(owing.length)} hint={owingArchived ? `incl. ${owingArchived} archived` : `of ${active.length} ${t.title.toLowerCase()}`} />
          <StatTile label={`Largest ${t.balance.toLowerCase()}`} value={biggest ? money(biggest.balance) : money(0)} hint={biggest ? biggest.name : "Nobody owes anything"} />
        </div>
      )}

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        {/* Tabs + search */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <nav className="flex flex-wrap gap-1" aria-label="Filter">
            {tabs.map((tab) => {
              const on = show === tab.key;
              return (
                <Link
                  key={tab.key}
                  href={href({ show: tab.key === "active" ? undefined : tab.key })}
                  aria-current={on ? "page" : undefined}
                  className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition ${on ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
                >
                  {tab.label}
                  <span className={`rounded-full px-1.5 text-xs tabular-nums ${on ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"}`}>{tab.count}</span>
                </Link>
              );
            })}
          </nav>
          <form method="GET" action={t.base} className="flex items-center gap-2">
            {show !== "active" && <input type="hidden" name="show" value={show} />}
            {sort !== "name" && <input type="hidden" name="sort" value={sort} />}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                name="q"
                defaultValue={q}
                placeholder="Search name or phone"
                className="w-full min-w-[14rem] rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
              />
            </div>
            {filtered && (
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
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">
                    <Link href={href({ sort: undefined })} className={`inline-flex items-center gap-1 ${sort === "name" ? "text-slate-900" : "hover:text-slate-800"}`}>
                      {word === "customer" ? "Customer" : "Supplier"}
                      {sort === "name" && <ArrowDown className="h-3 w-3" />}
                    </Link>
                  </th>
                  <th className="hidden px-4 py-2.5 md:table-cell">Phone</th>
                  <th className="hidden px-4 py-2.5 lg:table-cell">{kind === "customer" ? "Last sale" : "Last delivery"}</th>
                  {amounts && (
                    <th className="px-4 py-2.5 text-right">
                      <Link href={href({ sort: "due" })} className={`inline-flex items-center gap-1 ${sort === "due" ? "text-slate-900" : "hover:text-slate-800"}`}>
                        {t.balance}
                        {sort === "due" && <ArrowDown className="h-3 w-3" />}
                      </Link>
                    </th>
                  )}
                  {canEnter && <th className="w-24 px-4 py-2.5"></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((r) => {
                  const due = r.balance.toNumber();
                  const gone = Boolean(r.deletedAt);
                  return (
                    <tr key={r.id} className={`group hover:bg-slate-50 ${gone ? "opacity-70" : ""}`}>
                      <td className="px-4 py-3">
                        <Link href={`${t.base}/${r.id}`} className="flex items-center gap-3">
                          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${gone ? "bg-slate-100 text-slate-500" : "bg-indigo-50 text-indigo-700"}`}>{initials(r.name)}</span>
                          <span className="min-w-0">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-900 group-hover:text-indigo-700">{r.name}</span>
                              {"approvalStatus" in r && r.approvalStatus === "PENDING" && (
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Awaiting approval</span>
                              )}
                              {gone && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">Archived</span>}
                            </span>
                            <span className="block max-w-xs truncate text-xs text-slate-500">{r.address || <span className="text-slate-300">No address</span>}</span>
                          </span>
                        </Link>
                      </td>
                      <td className="hidden px-4 py-3 text-slate-700 md:table-cell">{r.phone ?? <span className="text-slate-300">—</span>}</td>
                      <td className="hidden px-4 py-3 lg:table-cell">
                        {r.activity?.date ? (
                          <>
                            <span className="block text-slate-700">{formatDate(r.activity.date)}</span>
                            <span className="block text-xs text-slate-400">
                              {r.activity.count} {kind === "customer" ? "invoice" : "deliver"}
                              {kind === "customer" ? (r.activity.count === 1 ? "" : "s") : r.activity.count === 1 ? "y" : "ies"}
                            </span>
                          </>
                        ) : (
                          <span className="text-xs text-slate-400">{kind === "customer" ? "No sales yet" : "No deliveries yet"}</span>
                        )}
                      </td>
                      {amounts && (
                        <td className="px-4 py-3 text-right tabular-nums">
                          <span className={`block font-semibold ${due > 0 ? "text-amber-700" : due < 0 ? "text-emerald-700" : "text-slate-400"}`}>{due === 0 ? money(0) : money(r.balance.abs())}</span>
                          {due > 0 ? (
                            <span className="ml-auto mt-1 block h-1 w-24 overflow-hidden rounded-full bg-slate-100">
                              <span className="block h-full rounded-full bg-amber-400" style={{ width: `${Math.max(6, Math.round((due / maxDue) * 100))}%` }} />
                            </span>
                          ) : (
                            <span className={`block text-xs ${due < 0 ? "text-emerald-700" : "text-slate-400"}`}>{due < 0 ? (kind === "customer" ? "In credit" : "Advance paid") : "Paid up"}</span>
                          )}
                        </td>
                      )}
                      {canEnter && (
                        <td className="px-4 py-3">
                          {!gone && (
                            <span className="flex justify-end gap-1.5 opacity-60 transition group-hover:opacity-100">
                              <Link
                                href={kind === "customer" ? `/sales/new?customerId=${r.id}` : "/stock-in/new"}
                                title={kind === "customer" ? "New sale" : "New stock in"}
                                aria-label={kind === "customer" ? `New sale for ${r.name}` : "New stock in"}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
                              >
                                {kind === "customer" ? <ShoppingBag className="h-4 w-4" /> : <PackagePlus className="h-4 w-4" />}
                              </Link>
                              <Link
                                href={`/payments/new?type=${kind === "customer" ? "CUSTOMER_IN" : "SUPPLIER_OUT"}&partyId=${r.id}`}
                                title={kind === "customer" ? "Receive payment" : "Pay"}
                                aria-label={kind === "customer" ? `Receive payment from ${r.name}` : `Pay ${r.name}`}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700"
                              >
                                <Banknote className="h-4 w-4" />
                              </Link>
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              {amounts && (
                <tfoot className="border-t border-slate-200 bg-slate-50 text-sm">
                  <tr>
                    <td className="px-4 py-2.5 font-medium text-slate-600" colSpan={3}>
                      {list.length} {list.length === 1 ? word : t.title.toLowerCase()}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-slate-900">{money(sum(list.map((r) => (r.balance.gt(0) ? r.balance : ZERO))))}</td>
                    {canEnter && <td></td>}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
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
