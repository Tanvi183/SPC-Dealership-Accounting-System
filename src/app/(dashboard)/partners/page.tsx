import Link from "next/link";
import { redirect } from "next/navigation";
import { PARTNERS_PAGE } from "@/lib/features";
import { Plus } from "lucide-react";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { sum } from "@/lib/money";
import { partnerStatements } from "@/lib/finance";
import { readReportRange } from "@/lib/report-range";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { PARTNER_TX_LABEL } from "@/lib/modules/money-entries";
import { PageHeader } from "@/components/page-header";
import { RangePicker } from "@/components/entries/range-picker";
import { Card, LinkButton, Stat, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { PartnerEditor } from "./partner-editor";

export default async function PartnersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("partners:view");
  if (!PARTNERS_PAGE) redirect("/money");
  const range = await readReportRange(await searchParams, "all");
  const canManage = hasPermission(session.user.role, "partners:manage");
  const [statements, partners, txns, shareholders, currency] = await Promise.all([
    partnerStatements(range.range),
    prisma.partner.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, include: { user: { select: { name: true } } } }),
    prisma.partnerTransaction.findMany({
      where: range.range ? { entryDate: { gte: range.range.start, lt: range.range.endExclusive } } : {},
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: 100,
      include: { partner: { select: { name: true } } },
    }),
    canManage
      ? prisma.user.findMany({ where: { role: "SHAREHOLDER", deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } })
      : Promise.resolve([]),
    getCurrency(),
  ]);
  const totalShare = sum(partners.map((p) => p.sharePercent));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Partners & Profit"
        description="Profit share = net profit × share %. Balance = opening capital + capital in + profit share − withdrawals − dividends."
        actions={
          canManage ? (
            <>
              <PartnerEditor shareholders={shareholders} currency={currency} />
              <LinkButton href="/partners/transactions/new">
                <Plus className="h-4 w-4" /> Capital / withdrawal
              </LinkButton>
            </>
          ) : undefined
        }
      />
      <RangePicker action="/partners" value={range} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Net profit (period)" value={formatCurrency(statements.netProfit, currency)} tone={statements.netProfit.isNegative() ? "red" : "green"} />
        <Stat label="Shares allocated" value={`${totalShare.toString()}%`} tone={totalShare.equals(100) ? undefined : "amber"} />
        <Stat label="Partners" value={String(partners.length)} />
      </div>
      <Table
        head={
          <tr>
            <th className={th}>Partner</th>
            <th className={`${th} text-right`}>Share</th>
            <th className={`${th} text-right`}>Opening</th>
            <th className={`${th} text-right`}>Capital in</th>
            <th className={`${th} text-right`}>Profit share</th>
            <th className={`${th} text-right`}>Withdrawals</th>
            <th className={`${th} text-right`}>Dividends</th>
            <th className={`${th} text-right`}>Balance</th>
            {canManage && <th className={th}></th>}
          </tr>
        }
        empty="No partners yet."
      >
        {statements.partners.map((s) => {
          const p = partners.find((x) => x.id === s.partnerId)!;
          return (
            <tr key={s.partnerId}>
              <td className={td}>
                {s.name}
                {p.user && <span className="block text-xs text-slate-500">login: {p.user.name}</span>}
              </td>
              <td className={tdNum}>{s.sharePercent.toString()}%</td>
              <td className={tdNum}>{formatCurrency(s.openingCapital, currency)}</td>
              <td className={tdNum}>{formatCurrency(s.capitalIn, currency)}</td>
              <td className={`${tdNum} ${s.profitShare.isNegative() ? "text-red-700" : ""}`}>{formatCurrency(s.profitShare, currency)}</td>
              <td className={tdNum}>{formatCurrency(s.withdrawals, currency)}</td>
              <td className={tdNum}>{formatCurrency(s.dividends, currency)}</td>
              <td className={`${tdNum} font-semibold`}>{formatCurrency(s.balance, currency)}</td>
              {canManage && (
                <td className={td}>
                  <PartnerEditor
                    shareholders={shareholders}
                    currency={currency}
                    id={p.id}
                    initial={{
                      name: p.name,
                      userId: p.userId ?? "",
                      sharePercent: p.sharePercent.toString(),
                      openingCapital: p.openingCapital.isZero() ? "" : p.openingCapital.toFixed(2),
                    }}
                  />
                </td>
              )}
            </tr>
          );
        })}
      </Table>
      {range.range && (
        <p className="text-xs text-slate-500">For a period, opening capital is not repeated; choose “All time” for running balances.</p>
      )}
      <Card title="Transactions">
        <Table
          head={
            <tr>
              <th className={th}>Date</th>
              <th className={th}>Partner</th>
              <th className={th}>Type</th>
              <th className={th}>Method</th>
              <th className={`${th} text-right`}>Amount</th>
              <th className={th}>Status</th>
            </tr>
          }
          empty="No transactions in this period."
        >
          {txns.map((t) => (
            <tr key={t.id}>
              <td className={td}>
                <Link href={`/partners/transactions/${t.id}`} className="text-indigo-700 hover:underline">
                  {formatDate(t.entryDate)}
                </Link>
              </td>
              <td className={td}>{t.partner.name}</td>
              <td className={td}>{PARTNER_TX_LABEL[t.type]}</td>
              <td className={td}>{PAYMENT_METHOD_LABEL[t.method]}</td>
              <td className={tdNum}>{formatCurrency(t.amount, currency)}</td>
              <td className={td}>
                <StatusBadge status={t.status} />
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
