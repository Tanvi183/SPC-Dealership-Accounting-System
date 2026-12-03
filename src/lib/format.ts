import { DEFAULT_BUSINESS_TIME_ZONE } from "./business-time";

/**
 * Display-only formatting. Accepts numbers, numeric strings or Decimal objects (anything with a
 * numeric toString()), so server code can pass Prisma Decimals without converting to float first.
 * Never do arithmetic on the formatted output — use src/lib/money.ts for calculations.
 */
export function formatCurrency(
  amount: number | string | { toString(): string } | null | undefined,
  currency = "BDT"
): string {
  const numeric = typeof amount === "number" ? amount : Number(String(amount ?? "0"));
  if (!Number.isFinite(numeric)) return currency === "BDT" ? "৳0.00" : "$0.00";

  if (currency === "BDT") {
    return `৳${numeric.toLocaleString("en-BD", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
  }).format(numeric);
}

/**
 * Dates are always shown in the business time zone, not the server's (UTC on Vercel) or the
 * viewer's browser zone, so every user and every server render sees the same calendar day.
 */
export function formatDate(
  date: Date | string | null | undefined,
  timeZone = DEFAULT_BUSINESS_TIME_ZONE
): string {
  if (!date) return "—";
  const parsed = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleDateString("en-GB", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function formatDateTime(
  date: Date | string | null | undefined,
  timeZone = DEFAULT_BUSINESS_TIME_ZONE
): string {
  if (!date) return "—";
  const parsed = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString("en-GB", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
