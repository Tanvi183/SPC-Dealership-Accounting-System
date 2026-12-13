import { Children } from "react";
import Link from "next/link";
import type { EntryStatus } from "@prisma/client";
import { cn } from "@/lib/utils";
import { DatePicker } from "@/components/ui/date-picker";

/** Small presentational pieces shared by every entry page (server-safe, no hooks). */

const STATUS_STYLE: Record<EntryStatus, string> = {
  DRAFT: "bg-slate-100 text-slate-700",
  PENDING: "bg-amber-100 text-amber-900",
  APPROVED: "bg-emerald-100 text-emerald-800",
  REJECTED: "bg-red-100 text-red-800",
  CANCELLED: "bg-slate-200 text-slate-600 line-through",
};

export function StatusBadge({ status }: { status: EntryStatus }) {
  return (
    <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold", STATUS_STYLE[status])}>
      {status.charAt(0) + status.slice(1).toLowerCase()}
    </span>
  );
}

export function Card({ title, actions, children, className }: { title?: string; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0 rounded-xl border border-slate-200 bg-white shadow-2xs", className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          {title && <h2 className="text-sm font-semibold text-slate-900">{title}</h2>}
          {actions}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Table({ head, children, empty }: { head: React.ReactNode; children: React.ReactNode; empty?: string }) {
  // Children.toArray flattens row arrays and drops false/null, so an empty list (even beside a
  // conditional totals row) counts as no rows.
  const hasRows = Children.toArray(children).length > 0;
  return (
    <div className="relative overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
          {head}
        </thead>
        <tbody className="divide-y divide-slate-100">
          {hasRows ? children : (
            <tr>
              <td colSpan={20} className="px-4 py-10 text-center text-sm text-slate-500">
                {empty ?? "Nothing here yet."}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export const th = "px-3 py-2.5";
export const td = "px-3 py-2.5 align-top";
export const tdNum = "px-3 py-2.5 text-right tabular-nums align-top";

export function LinkButton({ href, children, variant = "primary" }: { href: string; children: React.ReactNode; variant?: "primary" | "secondary" }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold transition",
        variant === "primary"
          ? "bg-slate-900 text-white hover:bg-slate-800"
          : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
      )}
    >
      {children}
    </Link>
  );
}

export function Stat({ label, value, tone, extra }: { label: string; value: string; tone?: "red" | "green" | "amber"; extra?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p
        className={cn(
          "mt-1 text-xl font-semibold tabular-nums",
          tone === "red" ? "text-red-700" : tone === "green" ? "text-emerald-700" : tone === "amber" ? "text-amber-700" : "text-slate-900"
        )}
      >
        {value}
        {extra}
      </p>
    </div>
  );
}

export function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-medium text-slate-900">{children}</dd>
    </div>
  );
}

/** GET filter form (status, dates, free text and extra selects). */
export function FilterBar({
  action,
  values,
  statuses = true,
  search,
  selects = [],
  keep = [],
}: {
  action: string;
  values: Record<string, string | undefined>;
  statuses?: boolean;
  search?: string;
  selects?: Array<{ name: string; label: string; options: Array<{ value: string; label: string }> }>;
  /** Other filters set elsewhere on the page (e.g. tabs) that filtering must keep. */
  keep?: string[];
}) {
  const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm";
  return (
    <form method="GET" action={action} className="mb-4 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-3 lg:grid-cols-6">
      {search && (
        <label className="text-xs font-medium text-slate-700 sm:col-span-2">
          {search}
          <input name="q" defaultValue={values.q ?? ""} className={cn(input, "mt-1")} />
        </label>
      )}
      {/* Status chosen elsewhere (tabs): keep it when filtering. */}
      {!statuses && values.status && <input type="hidden" name="status" value={values.status} />}
      {keep.map((k) => (values[k] ? <input key={k} type="hidden" name={k} value={values[k]} /> : null))}
      {statuses && (
        <label className="text-xs font-medium text-slate-700">
          Status
          <select name="status" defaultValue={values.status ?? ""} className={cn(input, "mt-1")}>
            <option value="">All</option>
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </label>
      )}
      {selects.map((s) => (
        <label key={s.name} className="text-xs font-medium text-slate-700">
          {s.label}
          <select name={s.name} defaultValue={values[s.name] ?? ""} className={cn(input, "mt-1")}>
            <option value="">All</option>
            {s.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      <label className="text-xs font-medium text-slate-700">
        From
        <DatePicker name="from" defaultValue={values.from ?? ""} placeholder="Any date" className={cn(input, "mt-1")} />
      </label>
      <label className="text-xs font-medium text-slate-700">
        To
        <DatePicker name="to" defaultValue={values.to ?? ""} placeholder="Any date" className={cn(input, "mt-1")} />
      </label>
      <div className="flex items-end gap-2">
        <button type="submit" className="rounded-lg bg-slate-900 px-4 py-1.5 text-sm font-semibold text-white hover:bg-slate-800">
          Filter
        </button>
        <Link href={action} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">
          Reset
        </Link>
      </div>
    </form>
  );
}

export function Pager({ page, pageSize, total, hrefFor }: { page: number; pageSize: number; total: number; hrefFor: (p: number) => string }) {
  if (total <= pageSize) return null;
  return (
    <nav className="mt-3 flex items-center justify-between text-sm text-slate-600" aria-label="Pagination">
      <span>
        {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
      </span>
      <div className="flex gap-2">
        {page > 1 && (
          <Link href={hrefFor(page - 1)} className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50">
            Previous
          </Link>
        )}
        {page * pageSize < total && (
          <Link href={hrefFor(page + 1)} className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50">
            Next
          </Link>
        )}
      </div>
    </nav>
  );
}
