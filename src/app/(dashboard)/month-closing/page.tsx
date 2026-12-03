import { requirePagePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { getBusinessTimeZone, getCurrency } from "@/lib/settings";
import { businessMonthRange, toBusinessMonthKey } from "@/lib/business-time";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { Table, td, tdNum, th } from "@/components/entries/ui";
import { MonthActions } from "./month-actions";

const PENDING_MODELS = ["stockIn", "sale", "saleReturn", "stockAdjustment", "expense", "payment", "partnerTransaction"] as const;

function previousMonths(current: string, count: number): string[] {
  const [y, m] = current.split("-").map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

export default async function MonthClosingPage() {
  await requirePagePermission("period:lock");
  const tz = await getBusinessTimeZone();
  const current = toBusinessMonthKey(new Date(), tz);
  const months = previousMonths(current, 13);
  const [locks, currency] = await Promise.all([prisma.periodLock.findMany({ where: { month: { in: months } }, include: { lockedBy: { select: { name: true } }, reopenedBy: { select: { name: true } } } }), getCurrency()]);
  const byMonth = new Map(locks.map((l) => [l.month, l]));
  const pending = await Promise.all(
    months.map(async (m) => {
      const { start, endExclusive } = businessMonthRange(m, tz);
      const where = { status: "PENDING" as const, entryDate: { gte: start, lt: endExclusive } };
      const counts = await Promise.all(
        PENDING_MODELS.map((model) => (prisma[model] as unknown as { count(a: { where: typeof where }): Promise<number> }).count({ where }))
      );
      return counts.reduce((a, b) => a + b, 0);
    })
  );

  return (
    <div className="max-w-5xl space-y-4">
      <PageHeader
        title="Month Closing"
        description="Closing a month freezes it: nothing dated in it can be added, approved, changed or cancelled until it is reopened with a reason."
      />
      <Table
        head={
          <tr>
            <th className={th}>Month</th>
            <th className={th}>Status</th>
            <th className={`${th} text-right`}>Pending entries</th>
            <th className={`${th} text-right`}>Net profit at close</th>
            <th className={th}>History</th>
            <th className={th}></th>
          </tr>
        }
      >
        {months.map((m, i) => {
          const lock = byMonth.get(m);
          const snap = (lock?.snapshot ?? null) as { netProfit?: string } | null;
          return (
            <tr key={m}>
              <td className={`${td} font-mono`}>{m}</td>
              <td className={td}>
                {m === current ? (
                  <span className="text-xs text-slate-500">Current month</span>
                ) : lock?.isLocked ? (
                  <span className="rounded-full bg-slate-900 px-2 py-0.5 text-xs font-semibold text-white">Closed</span>
                ) : (
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">Open</span>
                )}
              </td>
              <td className={`${tdNum} ${pending[i] ? "font-semibold text-amber-700" : ""}`}>{pending[i]}</td>
              <td className={tdNum}>{snap?.netProfit ? formatCurrency(snap.netProfit, currency) : "—"}</td>
              <td className={`${td} text-xs text-slate-500`}>
                {lock && <span className="block">Closed by {lock.lockedBy.name} · {formatDateTime(lock.lockedAt)}</span>}
                {lock?.reopenedAt && (
                  <span className="block">
                    Reopened by {lock.reopenedBy?.name} · {formatDateTime(lock.reopenedAt)}: {lock.reopenReason}
                  </span>
                )}
              </td>
              <td className={td}>
                {m !== current && <MonthActions month={m} locked={Boolean(lock?.isLocked)} canClose={pending[i] === 0} />}
              </td>
            </tr>
          );
        })}
      </Table>
      <p className="text-xs text-slate-500">Approve or reject every pending entry of a month before closing it.</p>
    </div>
  );
}
