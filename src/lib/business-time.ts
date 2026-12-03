/**
 * Business calendar helpers.
 *
 * Timestamps are stored in UTC, but the business runs on local time (Bangladesh, UTC+6). Every
 * "which day / which month does this belong to" question — daily reports, date filters, month
 * closing, invoice years — must be answered in the business time zone, never in UTC or in the
 * server's local zone. Otherwise a sale at 02:00 on 1 March in Dhaka (20:00 on 28 Feb UTC) would
 * land in February and month closing would lock the wrong records.
 *
 * Uses only Intl, so it works on the server, in the browser and in the Edge runtime, and handles
 * zones with daylight saving time as well.
 */

export const DEFAULT_BUSINESS_TIME_ZONE = "Asia/Dhaka";

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_KEY_RE = /^(\d{4})-(\d{2})$/;

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = getPartsFormatter(timeZone).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour") % 24,
    minute: get("minute"),
    second: get("second"),
  };
}

/** Offset of the zone from UTC at the given instant, in milliseconds (Asia/Dhaka: +6h). */
export function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const p = getZonedParts(date, timeZone);
  const asIfUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const wholeSeconds = Math.floor(date.getTime() / 1000) * 1000;
  return asIfUtc - wholeSeconds;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Business-local calendar day of an instant, as "YYYY-MM-DD". */
export function toBusinessDateKey(date: Date, timeZone = DEFAULT_BUSINESS_TIME_ZONE): string {
  const p = getZonedParts(date, timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** Business-local month of an instant, as "YYYY-MM" (the key used by period locks). */
export function toBusinessMonthKey(date: Date, timeZone = DEFAULT_BUSINESS_TIME_ZONE): string {
  return toBusinessDateKey(date, timeZone).slice(0, 7);
}

/** Business-local year of an instant (used for yearly invoice numbering). */
export function toBusinessYear(date: Date, timeZone = DEFAULT_BUSINESS_TIME_ZONE): number {
  return Number(toBusinessDateKey(date, timeZone).slice(0, 4));
}

export function isValidDateKey(key: string): boolean {
  const m = DATE_KEY_RE.exec(key);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function isValidMonthKey(key: string): boolean {
  const m = MONTH_KEY_RE.exec(key);
  return Boolean(m) && Number(m![2]) >= 1 && Number(m![2]) <= 12;
}

/** Converts a business-local wall-clock time to the UTC instant it represents. */
function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  timeZone: string
): Date {
  const guess = Date.UTC(year, month - 1, day);
  let result = guess - getTimeZoneOffsetMs(new Date(guess), timeZone);
  // Second pass corrects for an offset change (DST) between the guess and the result.
  const corrected = guess - getTimeZoneOffsetMs(new Date(result), timeZone);
  if (corrected !== result) result = corrected;
  return new Date(result);
}

/** UTC instant of business-local midnight that starts the given day ("YYYY-MM-DD"). */
export function businessDayStart(dateKey: string, timeZone = DEFAULT_BUSINESS_TIME_ZONE): Date {
  if (!isValidDateKey(dateKey)) throw new Error(`Invalid date "${dateKey}", expected YYYY-MM-DD`);
  const [y, m, d] = dateKey.split("-").map(Number) as [number, number, number];
  return zonedWallTimeToUtc(y, m, d, timeZone);
}

/**
 * Half-open UTC range [start, endExclusive) covering whole business-local days from `fromKey` to
 * `toKey` inclusive. Use with `gte` / `lt` (never `lte` 23:59:59.999).
 */
export function businessDateRange(
  fromKey: string,
  toKey: string,
  timeZone = DEFAULT_BUSINESS_TIME_ZONE
): { start: Date; endExclusive: Date } {
  const start = businessDayStart(fromKey, timeZone);
  const [y, m, d] = toKey.split("-").map(Number) as [number, number, number];
  if (!isValidDateKey(toKey)) throw new Error(`Invalid date "${toKey}", expected YYYY-MM-DD`);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  const endExclusive = zonedWallTimeToUtc(
    next.getUTCFullYear(),
    next.getUTCMonth() + 1,
    next.getUTCDate(),
    timeZone
  );
  return { start, endExclusive };
}

/** Half-open UTC range covering a whole business-local month ("YYYY-MM"). */
export function businessMonthRange(
  monthKey: string,
  timeZone = DEFAULT_BUSINESS_TIME_ZONE
): { start: Date; endExclusive: Date } {
  if (!isValidMonthKey(monthKey)) throw new Error(`Invalid month "${monthKey}", expected YYYY-MM`);
  const [y, m] = monthKey.split("-").map(Number) as [number, number];
  const next = new Date(Date.UTC(y, m, 1));
  return {
    start: zonedWallTimeToUtc(y, m, 1, timeZone),
    endExclusive: zonedWallTimeToUtc(
      next.getUTCFullYear(),
      next.getUTCMonth() + 1,
      1,
      timeZone
    ),
  };
}
