import type { EntryStatus } from "@prisma/client";
import { businessDateRange, businessDayStart, isValidDateKey, toBusinessDateKey } from "@/lib/business-time";
import { getBusinessTimeZone } from "@/lib/settings";

/** Reads the standard list filters (?status=&from=&to=&q=&page=) for entry list pages. */
export interface ListParams {
  status?: EntryStatus;
  from?: string;
  to?: string;
  q?: string;
  page: number;
  raw: Record<string, string | undefined>;
}

const STATUSES: EntryStatus[] = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"];

export function readListParams(sp: Record<string, string | string[] | undefined>): ListParams {
  const one = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
  };
  const raw: Record<string, string | undefined> = {};
  for (const k of Object.keys(sp)) raw[k] = one(k);
  const status = one("status") as EntryStatus | undefined;
  return {
    status: status && STATUSES.includes(status) ? status : undefined,
    from: one("from") && isValidDateKey(one("from")!) ? one("from") : undefined,
    to: one("to") && isValidDateKey(one("to")!) ? one("to") : undefined,
    q: one("q")?.slice(0, 80),
    page: Math.max(1, Math.floor(Number(one("page")) || 1)),
    raw,
  };
}

/** entryDate filter for whole business days. */
export async function entryDateWhere(p: Pick<ListParams, "from" | "to">) {
  if (!p.from && !p.to) return {};
  const tz = await getBusinessTimeZone();
  return {
    entryDate: {
      ...(p.from ? { gte: businessDayStart(p.from, tz) } : {}),
      ...(p.to ? { lt: businessDateRange(p.to, p.to, tz).endExclusive } : {}),
    },
  };
}

export function pageHref(base: string, raw: Record<string, string | undefined>, page: number): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(raw)) if (v && k !== "page") qs.set(k, v);
  if (page > 1) qs.set("page", String(page));
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
}

/** Today's date key in the business time zone (default for new entry forms). */
export async function todayKey(): Promise<string> {
  return toBusinessDateKey(new Date(), await getBusinessTimeZone());
}

export const PAGE_SIZE = 50;
