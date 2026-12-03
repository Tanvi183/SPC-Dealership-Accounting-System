import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getBusinessTimeZone } from "@/lib/settings";
import type { DateRange } from "@/lib/finance";
import type { TrendPoint } from "@/components/dashboard/trend-chart";

/**
 * Approved sales and expenses per business day (or per month when the range is long), for the
 * dashboard trend. Days are taken in the business time zone.
 */
export async function salesExpenseTrend(range: DateRange | undefined): Promise<TrendPoint[]> {
  const tz = await getBusinessTimeZone();
  const days = range?.start && range.endExclusive ? (range.endExclusive.getTime() - range.start.getTime()) / 86_400_000 : Infinity;
  const fmt = days > 62 ? "YYYY-MM" : "YYYY-MM-DD";
  const where = (col: string) => {
    const parts: Prisma.Sql[] = [Prisma.sql`"status" = 'APPROVED'`];
    if (range?.start) parts.push(Prisma.sql`${Prisma.raw(col)} >= ${range.start}`);
    if (range?.endExclusive) parts.push(Prisma.sql`${Prisma.raw(col)} < ${range.endExclusive}`);
    return Prisma.join(parts, " AND ");
  };
  const bucket = Prisma.sql`to_char(("entry_date" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, ${fmt})`;
  const [sales, expenses] = await Promise.all([
    prisma.$queryRaw<Array<{ b: string; v: Prisma.Decimal }>>`
      SELECT ${bucket} AS b, SUM("total") AS v FROM "sales" WHERE ${where('"entry_date"')} GROUP BY 1`,
    prisma.$queryRaw<Array<{ b: string; v: Prisma.Decimal }>>`
      SELECT ${bucket} AS b, SUM("amount") AS v FROM "expenses" WHERE ${where('"entry_date"')} GROUP BY 1`,
  ]);
  const map = new Map<string, TrendPoint>();
  const get = (b: string) => map.get(b) ?? map.set(b, { bucket: b, sales: 0, expenses: 0 }).get(b)!;
  for (const r of sales) get(r.b).sales = Number(r.v);
  for (const r of expenses) get(r.b).expenses = Number(r.v);
  return [...map.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));
}
