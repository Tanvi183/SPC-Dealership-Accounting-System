import { businessDateRange, isValidDateKey, toBusinessDateKey } from "@/lib/business-time";
import { getBusinessTimeZone } from "@/lib/settings";
import type { DateRange } from "@/lib/finance";

export type RangePreset = "today" | "month" | "year" | "all" | "custom";

export interface ReportRange {
  preset: RangePreset;
  /** Inclusive business-day keys (empty for "all"). */
  from: string;
  to: string;
  range: DateRange | undefined;
  label: string;
}

/** Pure: resolves a preset or custom from/to into inclusive day keys, given today's key. */
export function resolveRangeKeys(
  preset: string | undefined,
  from: string | undefined,
  to: string | undefined,
  today: string,
  fallback: RangePreset = "month"
): { preset: RangePreset; from: string; to: string } {
  const p = (["today", "month", "year", "all", "custom"] as const).includes(preset as RangePreset) ? (preset as RangePreset) : fallback;
  switch (p) {
    case "today":
      return { preset: p, from: today, to: today };
    case "month":
      return { preset: p, from: `${today.slice(0, 7)}-01`, to: today };
    case "year":
      return { preset: p, from: `${today.slice(0, 4)}-01-01`, to: today };
    case "all":
      return { preset: p, from: "", to: "" };
    case "custom": {
      const f = from && isValidDateKey(from) ? from : `${today.slice(0, 7)}-01`;
      const t = to && isValidDateKey(to) ? to : today;
      return f <= t ? { preset: p, from: f, to: t } : { preset: p, from: t, to: f };
    }
  }
}

export async function readReportRange(
  sp: Record<string, string | string[] | undefined>,
  fallback: RangePreset = "month"
): Promise<ReportRange> {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined));
  const tz = await getBusinessTimeZone();
  const today = toBusinessDateKey(new Date(), tz);
  const r = resolveRangeKeys(one("period"), one("from"), one("to"), today, fallback);
  if (!r.from) return { ...r, range: undefined, label: "All time" };
  const range = businessDateRange(r.from, r.to, tz);
  const label =
    r.preset === "today" ? `Today (${r.from})` : r.preset === "month" ? `This month (${r.from} to ${r.to})` : r.preset === "year" ? `This year (${r.from} to ${r.to})` : `${r.from} to ${r.to}`;
  return { ...r, range, label };
}
