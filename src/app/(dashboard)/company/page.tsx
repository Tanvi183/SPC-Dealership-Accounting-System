import Link from "next/link";
import { AlertTriangle, Building2, Download, FileText } from "lucide-react";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { companySummary, getCompany, otherSupplierCount } from "@/lib/company";
import { companyFormValues } from "@/lib/company-values";
import { PageHeader } from "@/components/page-header";
import { Card, DetailRow, LinkButton, Table, td, tdNum, th } from "@/components/entries/ui";
import { PartyEditor } from "@/components/parties/party-editor";

export const dynamic = "force-dynamic";

/** The dealer's one supplying company: profile, what we owe, and the running statement. */
export default async function CompanyPage() {
  const session = await requirePagePermission("catalog:view");
  const role = session.user.role;
  const isAdmin = hasPermission(role, "parties:manage");
  const amounts = hasPermission(role, "catalog:view_cost");
  const canEnter = hasPermission(role, "entries:create");
  const [company, currency] = await Promise.all([getCompany(), getCurrency()]);

  if (!company) {
    return (
      <div className="max-w-3xl">
        <PageHeader title="Company Account" description="The company you are a dealer of." />
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Building2 className="mx-auto h-10 w-10 text-slate-400" />
          <h2 className="mt-3 text-lg font-semibold text-slate-900">No company set up yet</h2>
          <p className="mt-1 text-sm text-slate-500">
            {isAdmin ? "Add the company you buy from. Stock-in and payments will use it automatically." : "Ask the Admin to set up the company."}
          </p>
          {isAdmin && (
            <div className="mt-5 flex justify-center">
              <PartyEditor kind="supplier" allowOpeningBalance currency={currency} buttonLabel="Set up company" />
            </div>
          )}
        </div>
      </div>
    );
  }

  const [summary, others] = await Promise.all([amounts ? companySummary(company) : Promise.resolve(null), otherSupplierCount(company.id)]);
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);
  const pct = summary?.creditUsedPct ?? null;
  const nearLimit = pct !== null && pct >= 80;

  return (
    <div className="space-y-5">
      <PageHeader
        title={company.name}
        description={`Company Account${company.dealerCode ? ` · Dealer code ${company.dealerCode}` : ""}`}
        actions={
          <>
            {canEnter && (
              <>
                <LinkButton href="/stock-in/new">Record purchase</LinkButton>
                <LinkButton href={`/payments/new?type=SUPPLIER_OUT&partyId=${company.id}`} variant="secondary">
                  Pay company
                </LinkButton>
              </>
            )}
            {isAdmin && (
              <PartyEditor kind="supplier" id={company.id} allowOpeningBalance currency={currency} initial={companyFormValues(company)} />
            )}
          </>
        }
      />

      {summary && nearLimit && (
        <div className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${pct! >= 100 ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {pct! >= 100 ? "Credit limit reached" : "Close to the credit limit"}: you owe {money(summary.owed)} of {money(summary.creditLimit)} ({pct}%).
          </span>
        </div>
      )}
      {summary?.due?.overdue && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Payment overdue: {money(summary.due.amount)} from {formatDate(summary.due.date)} was due on {formatDate(summary.due.dueDate)}.
          </span>
        </div>
      )}

      {summary && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {summary.owed.lt(0) ? (
            <Tile label="Advance with company" value={money(summary.owed.negated())} tone="green" hint="Paid in advance; used up by the next deliveries" />
          ) : (
            <Tile label="Total owed" value={money(summary.owed)} tone={summary.owed.gt(0) ? "amber" : "green"} hint="What you owe the company" />
          )}
          <Tile
            label="Credit limit used"
            value={pct === null ? "No limit set" : `${pct}%`}
            tone={pct === null ? undefined : pct >= 100 ? "red" : pct >= 80 ? "amber" : "green"}
            hint={pct === null ? "Set it with Edit" : `of ${money(summary.creditLimit)}`}
            bar={pct}
          />
          <Tile
            label="Last payment"
            value={summary.lastPayment ? money(summary.lastPayment.amount) : "—"}
            hint={summary.lastPayment ? formatDate(summary.lastPayment.date) : "No payment yet"}
          />
          <Tile
            label="Next payment due"
            value={summary.due ? formatDate(summary.due.dueDate) : "—"}
            tone={summary.due?.overdue ? "red" : undefined}
            hint={
              company.paymentTermsDays === 0
                ? "Set payment terms with Edit"
                : summary.due
                  ? `${money(summary.due.amount)} · ${company.paymentTermsDays}-day terms`
                  : "Nothing due"
            }
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card title="Company details" className="lg:col-span-1">
          <dl>
            <DetailRow label="Contact person">{company.contactPerson ?? "—"}</DetailRow>
            <DetailRow label="Phone">{company.phone ?? "—"}</DetailRow>
            <DetailRow label="Email">{company.email ?? "—"}</DetailRow>
            <DetailRow label="Address">{company.address ?? "—"}</DetailRow>
            <DetailRow label="Dealer code">{company.dealerCode ?? "—"}</DetailRow>
            <DetailRow label="Payment terms">{company.paymentTermsDays ? `${company.paymentTermsDays} days` : "—"}</DetailRow>
            {amounts && <DetailRow label="Credit limit">{company.creditLimit.isZero() ? "—" : money(company.creditLimit)}</DetailRow>}
            {amounts && <DetailRow label="Opening balance">{company.openingBalance.lt(0) ? `${money(company.openingBalance.negated())} advance` : money(company.openingBalance)}</DetailRow>}
            {company.note && <DetailRow label="Note">{company.note}</DetailRow>}
          </dl>
          {others > 0 && (
            <p className="mt-3 text-xs text-slate-500">
              {others} other supplier{others === 1 ? "" : "s"} on file.{" "}
              <Link href="/suppliers" className="text-indigo-700 hover:underline">
                See all
              </Link>
            </p>
          )}
        </Card>

        <div className="lg:col-span-2">
          {summary ? (
            <Card
              title="Statement"
              actions={
                <div className="flex gap-2">
                  <a href="/api/company/statement?format=pdf" className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    <FileText className="h-3.5 w-3.5" /> PDF
                  </a>
                  <a href="/api/company/statement?format=xlsx" className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    <Download className="h-3.5 w-3.5" /> Excel
                  </a>
                </div>
              }
            >
              <Table
                head={
                  <tr>
                    <th className={th}>Date</th>
                    <th className={th}>Detail</th>
                    <th className={`${th} text-right`}>Purchase</th>
                    <th className={`${th} text-right`}>Paid</th>
                    <th className={`${th} text-right`}>Balance (you owe / advance)</th>
                  </tr>
                }
              >
                <tr className="bg-slate-50">
                  <td className={td}>{formatDate(summary.openingDate)}</td>
                  <td className={td}>Opening balance</td>
                  <td className={tdNum}></td>
                  <td className={tdNum}></td>
                  <td className={tdNum}>{company.openingBalance.lt(0) ? <span className="text-emerald-700">{money(company.openingBalance.negated())} <span className="text-xs font-medium">advance</span></span> : money(company.openingBalance)}</td>
                </tr>
                {summary.rows.map((r, i) => (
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
                    <td className={tdNum}>{r.debit.isZero() ? "" : money(r.debit)}</td>
                    <td className={tdNum}>{r.credit.isZero() ? "" : money(r.credit)}</td>
                    <td className={`${tdNum} font-semibold`}>
                      {r.balance.lt(0) ? (
                        <span className="text-emerald-700">
                          {money(r.balance.negated())} <span className="text-xs font-medium">advance</span>
                        </span>
                      ) : (
                        money(r.balance)
                      )}
                    </td>
                  </tr>
                ))}
              </Table>
            </Card>
          ) : (
            <Card title="Statement">
              <p className="p-4 text-sm text-slate-500">Amounts owed to the company are visible to the Admin and Shareholders only.</p>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function Tile({ label, value, hint, tone, bar }: { label: string; value: string; hint?: string; tone?: "red" | "amber" | "green"; bar?: number | null }) {
  const color = tone === "red" ? "text-red-700" : tone === "amber" ? "text-amber-700" : tone === "green" ? "text-emerald-700" : "text-slate-900";
  const barColor = tone === "red" ? "bg-red-500" : tone === "amber" ? "bg-amber-500" : "bg-emerald-500";
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular-nums ${color}`}>{value}</p>
      {typeof bar === "number" && (
        <div className="mt-2 h-1.5 rounded-full bg-slate-100">
          <div className={`h-1.5 rounded-full ${barColor}`} style={{ width: `${Math.min(100, Math.max(2, bar))}%` }} />
        </div>
      )}
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
