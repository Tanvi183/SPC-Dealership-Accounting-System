import Link from "next/link";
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

export async function PartyListPage({ kind, searchParams }: { kind: Kind; searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const sp = await searchParams;
  const q = sp.q?.trim() ?? "";
  const show = sp.show ?? "active";
  const t = TEXT[kind];
  const amounts = canSeeAmounts(kind, session.user.role);
  const where = {
    ...(show === "archived" ? { deletedAt: { not: null } } : { deletedAt: null }),
    ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" as const } }, { phone: { contains: q } }] } : {}),
  };
  const rows =
    kind === "customer"
      ? await prisma.customer.findMany({ where: { ...where, isWalkIn: false }, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true, address: true, approvalStatus: true } })
      : await prisma.supplier.findMany({ where, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true, address: true } });
  const [balances, currency] = await Promise.all([amounts ? balancesFor(kind, rows.map((r) => r.id)) : Promise.resolve(new Map()), getCurrency()]);
  let list = rows.map((r) => ({ ...r, balance: (balances.get(r.id) as typeof ZERO | undefined) ?? ZERO }));
  if (show === "owing") list = list.filter((r) => r.balance.gt(0));
  const totalBalance = sum(list.map((r) => r.balance));
  const canManage = hasPermission(session.user.role, "parties:manage");
  const canCreate = kind === "customer" ? hasPermission(session.user.role, "customers:create") : canManage;
  const input = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm";

  return (
    <div>
      <PageHeader
        title={t.title}
        description={t.desc}
        actions={canCreate ? <PartyEditor kind={kind} allowOpeningBalance={canManage} currency={currency} /> : undefined}
      />
      {amounts && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2">
          <Stat label={`${t.title} listed`} value={String(list.length)} />
          <Stat label={`Total ${t.balance.toLowerCase()}`} value={formatCurrency(totalBalance, currency)} tone={totalBalance.gt(0) ? "amber" : undefined} />
        </div>
      )}
      <form method="GET" className="mb-4 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-4">
        <label className="text-xs font-medium text-slate-700 sm:col-span-2">
          Name or phone
          <input name="q" defaultValue={q} className={input} />
        </label>
        <label className="text-xs font-medium text-slate-700">
          Show
          <select name="show" defaultValue={show} className={input}>
            <option value="active">Active</option>
            {amounts && <option value="owing">With {t.balance.toLowerCase()}</option>}
            <option value="archived">Archived</option>
          </select>
        </label>
        <div className="flex items-end gap-2">
          <button className="rounded-lg bg-slate-900 px-4 py-1.5 text-sm font-semibold text-white">Filter</button>
          <Link href={t.base} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700">
            Reset
          </Link>
        </div>
      </form>
      <Table
        head={
          <tr>
            <th className={th}>Name</th>
            <th className={th}>Phone</th>
            <th className={th}>Address</th>
            {amounts && <th className={`${th} text-right`}>{t.balance}</th>}
          </tr>
        }
        empty={`No ${t.title.toLowerCase()} found.`}
      >
        {list.map((r) => (
          <tr key={r.id} className="hover:bg-slate-50">
            <td className={td}>
              <Link href={`${t.base}/${r.id}`} className="font-medium text-indigo-700 hover:underline">
                {r.name}
              </Link>
              {"approvalStatus" in r && r.approvalStatus === "PENDING" && (
                <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Awaiting approval</span>
              )}
            </td>
            <td className={td}>{r.phone ?? "—"}</td>
            <td className={td}>{r.address ?? "—"}</td>
            {amounts && (
              <td className={`${tdNum} ${r.balance.gt(0) ? "font-semibold text-amber-700" : r.balance.lt(0) ? "text-emerald-700" : ""}`}>
                {formatCurrency(r.balance, currency)}
              </td>
            )}
          </tr>
        ))}
      </Table>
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
