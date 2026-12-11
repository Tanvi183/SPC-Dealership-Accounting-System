import Link from "next/link";
import { FileDown, FileSpreadsheet } from "lucide-react";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { PAGE_SIZE, pageHref, readListParams } from "@/lib/entries/list-query";
import { DISCOUNT_KIND_LABEL, discountTabCounts, loadDiscounts, readDiscountShow, type DiscountKind, type DiscountShow } from "@/lib/discounts";
import { PageHeader } from "@/components/page-header";
import { FilterBar, Pager, Table, td, tdNum, th } from "@/components/entries/ui";
import { StatTile } from "@/components/entries/list-kit";

const BADGE: Record<DiscountKind, string> = {
  INVOICE: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  PAYMENT: "bg-amber-50 text-amber-800 ring-amber-200",
  RECEIVED: "bg-emerald-50 text-emerald-700 ring-emerald-200",
};

/**
 * Every discount in one list, each with its document number: discounts given to customers (on the
 * invoice, or when they paid) and, for roles that see purchase prices, discounts the company gave
 * on a delivery (with its GRN). Tabs pick given or received; PDF / Excel follow the same filters.
 */
export default async function DiscountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const canCost = hasPermission(session.user.role, "catalog:view_cost");
  const p = readListParams(await searchParams);
  const show = readDiscountShow(p.raw.show, canCost);
  const currency = await getCurrency();
  const [{ rows, totals }, tabCounts] = await Promise.all([loadDiscounts({ p, canCost, show, currency }), discountTabCounts(p, canCost)]);
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);

  const page = rows.slice((p.page - 1) * PAGE_SIZE, p.page * PAGE_SIZE);
  const filtered = Boolean(p.q || p.from || p.to || show !== "all");
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  // Links keep the search and dates; the tab sets "show".
  const qsWith = (extra: Record<string, string>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(p.raw)) if (v && ["q", "from", "to", "show"].includes(k)) q.set(k, v);
    for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v); else q.delete(k);
    return q.toString();
  };
  const tabHref = (t: DiscountShow) => {
    const qs = qsWith({ show: t === "all" ? "" : t });
    return `/discounts${qs ? `?${qs}` : ""}`;
  };
  const tabs: Array<{ key: DiscountShow; label: string; n: number }> = canCost
    ? [
        { key: "all", label: "All", n: tabCounts.all },
        { key: "given", label: "Given to customers", n: tabCounts.given },
        { key: "received", label: "Received from company", n: tabCounts.received },
      ]
    : [];
  const exportBtn = "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50";
  const exportQs = qsWith({});

  return (
    <div className="space-y-5">
      <PageHeader
        title="Discounts"
        description={
          canCost
            ? "Every discount with its document: given to customers on an invoice or when they paid, and received from the company on a delivery."
            : "Every discount given to customers, with its invoice: on the invoice itself, or when the customer paid their due."
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <a href={`/api/discounts/export?${exportQs ? `${exportQs}&` : ""}format=pdf`} className={exportBtn}>
              <FileDown className="h-4 w-4" /> PDF
            </a>
            <a href={`/api/discounts/export${exportQs ? `?${exportQs}` : ""}`} className={exportBtn}>
              <FileSpreadsheet className="h-4 w-4" /> Excel
            </a>
          </div>
        }
      />

      <div className={`grid gap-4 sm:grid-cols-2 ${canCost && show === "all" ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}>
        {show !== "received" && (
          <>
            <StatTile label="Total given" value={money(totals.given)} hint={count(totals.givenCount, "discount")} tone={totals.given.gt(0) ? "amber" : undefined} />
            <StatTile label="On invoices" value={money(totals.onInvoices)} hint={count(totals.invoiceCount, "invoice")} />
            <StatTile label="When customers paid" value={money(totals.onPayments)} hint={count(totals.paymentCount, "payment")} />
          </>
        )}
        {canCost && show !== "given" && (
          <StatTile label="Received from company" value={money(totals.received)} hint={count(totals.receivedCount, "delivery")} tone={totals.received.gt(0) ? "green" : undefined} />
        )}
      </div>

      {tabs.length > 0 && (
        <nav className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-2xs" aria-label="Filter by kind">
          {tabs.map((t) => {
            const active = show === t.key;
            return (
              <Link
                key={t.key}
                href={tabHref(t.key)}
                aria-current={active ? "page" : undefined}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium ${active ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
              >
                {t.label}
                <span className={`rounded-full px-1.5 text-xs tabular-nums ${active ? "bg-white/20" : "bg-slate-100 text-slate-500"}`}>{t.n}</span>
              </Link>
            );
          })}
        </nav>
      )}

      <FilterBar action="/discounts" values={p.raw} statuses={false} keep={["show"]} search={canCost ? "Invoice / GRN no., name or reason" : "Invoice no., customer or reason"} />

      <Table
        head={
          <tr>
            <th className={th}>Date</th>
            <th className={th}>{canCost ? "Invoice / GRN no." : "Invoice no."}</th>
            <th className={th}>{canCost ? "Customer / company" : "Customer"}</th>
            <th className={th}>Kind</th>
            <th className={th}>Details</th>
            <th className={`${th} text-right`}>Discount</th>
          </tr>
        }
        empty={filtered ? "No discounts match these filters." : "No discounts yet."}
      >
        {page.map((r) => (
          <tr key={r.key} className="hover:bg-slate-50">
            <td className={`${td} whitespace-nowrap`}>{formatDate(r.date)}</td>
            <td className={`${td} whitespace-nowrap`}>
              {r.docNo && r.docHref ? (
                <Link href={r.docHref} className="font-mono text-xs font-semibold text-indigo-700 hover:underline">
                  {r.docNo}
                </Link>
              ) : (
                <span className="text-xs text-slate-400">General payment</span>
              )}
            </td>
            <td className={td}>
              {r.partyHref ? (
                <Link href={r.partyHref} className="font-medium text-slate-800 hover:text-indigo-700 hover:underline">
                  {r.party}
                </Link>
              ) : (
                <span className="font-medium text-slate-800">{r.party}</span>
              )}
            </td>
            <td className={td}>
              <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${BADGE[r.kind]}`}>{DISCOUNT_KIND_LABEL[r.kind]}</span>
            </td>
            <td className={`${td} text-slate-600`}>
              <Link href={r.href} className="hover:text-indigo-700 hover:underline">
                {r.detail}
              </Link>
            </td>
            <td className={`${tdNum} font-semibold ${r.kind === "RECEIVED" ? "text-emerald-700" : "text-amber-700"}`}>
              {r.kind === "RECEIVED" ? "+" : "−"} {money(r.discount)}
            </td>
          </tr>
        ))}
      </Table>
      <Pager page={p.page} pageSize={PAGE_SIZE} total={rows.length} hrefFor={(n) => pageHref("/discounts", p.raw, n)} />
    </div>
  );
}
