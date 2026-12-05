import Link from "next/link";
import type { ReportRange } from "@/lib/report-range";
import { DatePicker } from "@/components/ui/date-picker";

/** GET form with period presets and a custom from/to. */
export function RangePicker({ action, value, extra = {} }: { action: string; value: ReportRange; extra?: Record<string, string> }) {
  const presets = [
    ["today", "Today"],
    ["month", "This month"],
    ["year", "This year"],
    ["all", "All time"],
  ] as const;
  const qs = (period: string) => new URLSearchParams({ ...extra, period }).toString();
  return (
    <div className="mb-4 flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
      {presets.map(([p, label]) => (
        <Link
          key={p}
          href={`${action}?${qs(p)}`}
          className={`rounded-lg px-3 py-1.5 text-sm font-medium ${value.preset === p ? "bg-slate-900 text-white" : "border border-slate-300 text-slate-700 hover:bg-slate-50"}`}
        >
          {label}
        </Link>
      ))}
      <form method="GET" action={action} className="flex flex-wrap items-end gap-2">
        {Object.entries(extra).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <input type="hidden" name="period" value="custom" />
        <label className="text-xs text-slate-600">
          From
          <DatePicker name="from" defaultValue={value.from} placeholder="Start" className="mt-0.5 w-40 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-sm text-slate-900" />
        </label>
        <label className="text-xs text-slate-600">
          To
          <DatePicker name="to" defaultValue={value.to} placeholder="End" className="mt-0.5 w-40 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-sm text-slate-900" />
        </label>
        <button className={`rounded-lg px-3 py-1.5 text-sm font-medium ${value.preset === "custom" ? "bg-slate-900 text-white" : "border border-slate-300 text-slate-700"}`}>
          Apply
        </button>
      </form>
      <span className="ml-auto text-xs text-slate-500">{value.label}</span>
    </div>
  );
}
