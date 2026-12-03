import { Prisma } from "@prisma/client";

/**
 * Exact decimal arithmetic for money and quantities.
 *
 * JavaScript numbers are binary floats: 0.1 + 0.2 = 0.30000000000000004, so summing invoices,
 * costs or partner shares with them drifts by paisa. Every calculation on money or stock
 * quantity must use Decimal (the same decimal.js type Prisma returns for @db.Decimal columns)
 * and round explicitly:
 *   - money:     2 decimal places, half-up   (matches Decimal(14, 2) columns)
 *   - quantity:  4 decimal places, half-up   (matches Decimal(14, 4) columns)
 *   - unit cost: 4 decimal places            (weighted average cost per base unit)
 * Convert to number only for display, via src/lib/format.ts.
 */

export const Decimal = Prisma.Decimal;
export type Decimal = Prisma.Decimal;

/** Anything that can be turned into a Decimal without losing precision. */
export type DecimalLike = Prisma.Decimal | string | number;

export const MONEY_DP = 2;
export const QTY_DP = 4;
export const UNIT_COST_DP = 4;

const ROUND_HALF_UP = Prisma.Decimal.ROUND_HALF_UP;

export function dec(value: DecimalLike): Decimal {
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new Error(`Cannot convert non-finite number ${value} to Decimal`);
  }
  if (typeof value === "string" && value.trim() === "") {
    throw new Error("Cannot convert an empty string to Decimal");
  }
  return new Prisma.Decimal(value);
}

export const ZERO: Decimal = new Prisma.Decimal(0);

export function roundMoney(value: DecimalLike): Decimal {
  return dec(value).toDecimalPlaces(MONEY_DP, ROUND_HALF_UP);
}

export function roundQty(value: DecimalLike): Decimal {
  return dec(value).toDecimalPlaces(QTY_DP, ROUND_HALF_UP);
}

export function roundUnitCost(value: DecimalLike): Decimal {
  return dec(value).toDecimalPlaces(UNIT_COST_DP, ROUND_HALF_UP);
}

export function sum(values: Iterable<DecimalLike>): Decimal {
  let total = ZERO;
  for (const v of values) total = total.plus(dec(v));
  return total;
}

/** Number of digits after the decimal point in a plain decimal string ("12.50" -> 2). */
export function decimalPlacesOf(value: string | number): number {
  const s = String(value).trim();
  if (/e/i.test(s)) return Number.POSITIVE_INFINITY; // exponent notation: treat as too precise
  const frac = s.split(".")[1];
  return frac ? frac.length : 0;
}

/**
 * Splits `total` across `weights` (e.g. partner share %) so the parts add up to exactly `total`.
 * Plain per-part rounding can lose or invent a paisa (100 / 3 -> 33.33 x 3 = 99.99); this uses the
 * largest-remainder method on the smallest unit (1 paisa at dp = 2).
 */
export function allocateProportionally(
  total: DecimalLike,
  weights: DecimalLike[],
  dp: number = MONEY_DP
): Decimal[] {
  if (weights.length === 0) return [];
  const w = weights.map(dec);
  if (w.some((x) => x.isNegative())) throw new Error("Allocation weights cannot be negative");
  const weightSum = sum(w);
  if (weightSum.isZero()) throw new Error("Allocation weights must not all be zero");

  const unit = new Prisma.Decimal(10).pow(-dp);
  const totalUnits = dec(total).toDecimalPlaces(dp, ROUND_HALF_UP).div(unit); // integer, may be negative
  const sign = totalUnits.isNegative() ? -1 : 1;
  const absUnits = totalUnits.abs();

  const exact = w.map((x) => absUnits.times(x).div(weightSum));
  const floors = exact.map((x) => x.floor());
  let remaining = absUnits.minus(sum(floors)).toNumber(); // small integer: < number of parts

  const order = exact
    .map((x, i) => ({ i, rem: x.minus(floors[i]!) }))
    .sort((a, b) => b.rem.comparedTo(a.rem) || a.i - b.i);

  const units = [...floors];
  for (const { i } of order) {
    if (remaining <= 0) break;
    units[i] = units[i]!.plus(1);
    remaining -= 1;
  }

  return units.map((u) => u.times(unit).times(sign).toDecimalPlaces(dp));
}
