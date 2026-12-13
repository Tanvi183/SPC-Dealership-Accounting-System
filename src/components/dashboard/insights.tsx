import Link from "next/link";
import { formatCurrency, formatDateTime } from "@/lib/format";
import type { Ranked } from "@/lib/dashboard-insights";
import { Card, td, tdNum, th, Table } from "@/components/entries/ui";

/** A ranked list with proportional bars (no chart library needed). */
export function RankedCard({ title, rows, currency, empty, unit }: { title: string; rows: Ranked[]; currency: string; empty: string; unit?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <Card title={title}>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-slate-500">{empty}</p>
      ) : (
        <ul className="space-y-3 p-4">
          {rows.map((r, i) => (
            <li key={`${i}-${r.label}`}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate font-medium text-slate-800">{r.label}</span>
                <span className="shrink-0 tabular-nums text-slate-700">
                  {formatCurrency(r.value, currency)}
                  {unit && r.extra != null ? <span className="ml-2 text-xs text-slate-400">{r.extra} {unit}</span> : null}
                </span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-slate-100">
                <div className="h-1.5 rounded-full bg-indigo-500" style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function ReturnsCard({ good, damaged, currency }: { good: { pieces: number; value: number }; damaged: { pieces: number; value: number }; currency: string }) {
  const cell = (label: string, d: { pieces: number; value: number }, tone: string) => (
    <div className={`rounded-lg border p-3 ${tone}`}>
      <p className="text-xs font-medium uppercase tracking-wide">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{d.pieces} pcs</p>
      <p className="text-xs opacity-80">{formatCurrency(d.value, currency)}</p>
    </div>
  );
  return (
    <Card title="Returns: good vs damaged">
      <div className="grid grid-cols-2 gap-3 p-4">
        {cell("Good (back to stock)", good, "border-emerald-200 bg-emerald-50 text-emerald-800")}
        {cell("Damaged", damaged, "border-amber-200 bg-amber-50 text-amber-800")}
      </div>
    </Card>
  );
}

export function DamagedStockCard({ rows, currency, canCost }: { rows: Array<{ id: string; sku: string; name: string; pieces: number; value: number }>; currency: string; canCost: boolean }) {
  return (
    <Card title="Damaged stock">
      <Table
        head={
          <tr>
            <th className={th}>SKU</th>
            <th className={th}>Product</th>
            <th className={`${th} text-right`}>Pieces</th>
            {canCost && <th className={`${th} text-right`}>Value</th>}
          </tr>
        }
        empty="No damaged stock."
      >
        {rows.map((r) => (
          <tr key={r.id}>
            <td className={td}>
              <Link href={`/stock/${r.id}`} className="font-mono text-xs font-semibold text-indigo-700 hover:underline">{r.sku}</Link>
            </td>
            <td className={td}>{r.name}</td>
            <td className={tdNum}>{r.pieces}</td>
            {canCost && <td className={tdNum}>{formatCurrency(r.value, currency)}</td>}
          </tr>
        ))}
      </Table>
    </Card>
  );
}

export function ActivityCard({ rows }: { rows: Array<{ id: string; createdAt: Date; who: string; what: string; record: string; ref: { label: string; href?: string } | null }> }) {
  return (
    <Card title="Recent activity" actions={<Link href="/audit-log" className="text-xs font-medium text-indigo-700 hover:underline">See all</Link>}>
      <ul className="divide-y divide-slate-100">
        {rows.length === 0 && <li className="px-4 py-6 text-center text-sm text-slate-500">No activity yet.</li>}
        {rows.map((a) => (
          <li key={a.id} className="flex items-baseline justify-between gap-3 px-4 py-2 text-sm">
            <span className="truncate text-slate-700">
              <span className="font-medium">{a.who}</span> · {a.what}{" "}
              <span className="text-slate-500">
                {a.record}
                {a.ref && (
                  <>
                    {" "}
                    {a.ref.href ? (
                      <Link href={a.ref.href} className="text-indigo-700 hover:underline">
                        {a.ref.label}
                      </Link>
                    ) : (
                      a.ref.label
                    )}
                  </>
                )}
              </span>
            </span>
            <span className="shrink-0 text-xs text-slate-400">{formatDateTime(a.createdAt)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
