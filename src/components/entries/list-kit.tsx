import Link from "next/link";
import type { EntryStatus } from "@prisma/client";

/** Shared pieces for the entry list pages (Sales, Stock In): summary tiles and status tabs. */

export function StatTile({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "green" | "amber" }) {
  const color = tone === "green" ? "text-emerald-700" : tone === "amber" ? "text-amber-700" : "text-slate-900";
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular-nums ${color}`}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export const STATUS_TABS: Array<{ label: string; status?: EntryStatus }> = [
  { label: "All" },
  { label: "Pending", status: "PENDING" },
  { label: "Approved", status: "APPROVED" },
  { label: "Rejected", status: "REJECTED" },
  { label: "Cancelled", status: "CANCELLED" },
];

/** Status filter as tabs with counts; keeps the other filters in the link. */
export function StatusTabs({
  path,
  raw,
  current,
  counts,
}: {
  path: string;
  raw: Record<string, string | undefined>;
  current?: EntryStatus | null;
  counts: Array<{ status: EntryStatus; _count: number }>;
}) {
  const countOf = (s?: EntryStatus) => (s ? (counts.find((c) => c.status === s)?._count ?? 0) : counts.reduce((a, c) => a + c._count, 0));
  const hrefFor = (s?: EntryStatus) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(raw)) if (v && k !== "status" && k !== "page") q.set(k, v);
    if (s) q.set("status", s);
    const qs = q.toString();
    return `${path}${qs ? `?${qs}` : ""}`;
  };
  return (
    <nav className="mb-4 flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-2xs" aria-label="Filter by status">
      {STATUS_TABS.map((t) => {
        const active = (current ?? undefined) === t.status;
        return (
          <Link
            key={t.label}
            href={hrefFor(t.status)}
            aria-current={active ? "page" : undefined}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium ${active ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
          >
            {t.label}
            <span className={`rounded-full px-1.5 text-xs tabular-nums ${active ? "bg-white/20" : "bg-slate-100 text-slate-500"}`}>{countOf(t.status)}</span>
          </Link>
        );
      })}
    </nav>
  );
}
