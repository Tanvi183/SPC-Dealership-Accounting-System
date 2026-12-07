import { z } from "zod";
import type { EntryUnit, PaymentMethod } from "@prisma/client";
import { UserFacingError } from "@/lib/errors";
import { convertToPieces } from "@/lib/ledger";
import {
  type Decimal,
  type DecimalLike,
  ZERO,
  allocateProportionally,
  dec,
  roundMoney,
  roundUnitCost,
  sum,
} from "@/lib/money";
import { isValidDateKey } from "@/lib/business-time";
import { moneyAmountSchema, quantitySchema } from "@/lib/validators";

/**
 * Shared rules for entry lines (stock in, sale, return, adjustment). Pure functions: no database.
 *
 * - Users type a quantity in whole PIECES. (Older entries may have been typed in boxes or sq ft;
 *   resolveQuantity still converts those.)
 * - Prices are typed per PIECE. A line total is price x pieces, rounded once to money.
 * - Each line keeps the variant's conversion at the time of entry, so later catalog edits never
 *   change an old document.
 */

export const ENTRY_UNITS = ["BOX", "PIECE", "SQFT"] as const satisfies readonly EntryUnit[];
export const PAYMENT_METHODS = ["CASH", "BANK", "MOBILE"] as const satisfies readonly PaymentMethod[];

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: "Cash",
  BANK: "Bank",
  MOBILE: "Mobile banking",
};

export interface LineVariant {
  id: string;
  sku: string;
  unitsPerBox: DecimalLike;
  sqftPerBox: DecimalLike;
}

export interface ResolvedQuantity {
  entryUnit: EntryUnit;
  entryQuantity: Decimal;
  /** Whole pieces. */
  quantity: Decimal;
  unitsPerBox: Decimal;
  sqftPerBox: Decimal;
}

/** Converts what the user typed into whole pieces, with a message naming the SKU on failure. */
export function resolveQuantity(variant: LineVariant, unit: EntryUnit, quantity: DecimalLike): ResolvedQuantity {
  try {
    const pieces = convertToPieces(quantity, unit, variant);
    if (pieces.lte(0)) throw new UserFacingError("Quantity must be greater than zero.");
    return {
      entryUnit: unit,
      entryQuantity: dec(quantity),
      quantity: pieces,
      unitsPerBox: dec(variant.unitsPerBox),
      sqftPerBox: dec(variant.sqftPerBox),
    };
  } catch (error) {
    if (error instanceof UserFacingError) throw new UserFacingError(`${variant.sku}: ${error.message}`);
    throw error;
  }
}

/** Value of `quantity` (pieces, or sq ft for SQFT pricing) at a unit price, rounded once to money. */
export function lineValue(unitPrice: DecimalLike, quantity: DecimalLike): Decimal {
  return roundMoney(dec(unitPrice).times(dec(quantity)));
}

export type PriceBasis = "PIECE" | "SQFT";

/** Sq ft covered by `pieces` (sq ft per box / pieces per box, kept exact). */
/** Sq ft per box of 1 means the item has no sq ft size (the field was left blank). */
export function hasSqftSize(unitsPerBox: DecimalLike, sqftPerBox: DecimalLike): boolean {
  return dec(unitsPerBox).gt(0) && !dec(sqftPerBox).eq(1);
}

export function sqftOf(pieces: DecimalLike, unitsPerBox: DecimalLike, sqftPerBox: DecimalLike): Decimal {
  const per = dec(unitsPerBox);
  return per.gt(0) ? dec(pieces).times(dec(sqftPerBox)).div(per) : ZERO;
}

/** What the price multiplies: pieces, or the sq ft those pieces cover. */
export function billedQuantity(pieces: DecimalLike, basis: PriceBasis, unitsPerBox: DecimalLike, sqftPerBox: DecimalLike): Decimal {
  return basis === "SQFT" ? sqftOf(pieces, unitsPerBox, sqftPerBox) : dec(pieces);
}

/** A catalog price turned into a per-piece cost (for valuing stock when there is no average cost yet). */
export function pricePerPiece(price: DecimalLike, basis: PriceBasis, unitsPerBox: DecimalLike, sqftPerBox: DecimalLike): Decimal {
  return roundUnitCost(billedQuantity(1, basis, unitsPerBox, sqftPerBox).times(dec(price)));
}

/** Short unit label for a price: "/sq ft" or "/pc". */
export function perLabel(basis: PriceBasis): string {
  return basis === "SQFT" ? "/sq ft" : "/pc";
}

/**
 * Landed cost per piece for each stock-in line: (line total + its share of transport) / pieces.
 * Transport is split by line value (largest remainder, so the shares add up exactly); when every
 * line is free (value 0) it is split by pieces instead.
 */
export function landedUnitCosts(
  lines: Array<{ lineTotal: DecimalLike; quantity: DecimalLike }>,
  transportCost: DecimalLike
): Decimal[] {
  if (lines.length === 0) return [];
  const transport = dec(transportCost);
  const values = lines.map((l) => dec(l.lineTotal));
  const weights = sum(values).isZero() ? lines.map((l) => dec(l.quantity)) : values;
  const shares = transport.isZero() ? lines.map(() => ZERO) : allocateProportionally(transport, weights);
  return lines.map((l, i) => roundUnitCost(values[i]!.plus(shares[i]!).div(dec(l.quantity))));
}

/**
 * Credit for returning `returnQty` pieces of a sale line: the line's net value (after its
 * discount) pro rata, so returning everything credits exactly what was charged.
 */
export function returnLineValue(saleLineTotal: DecimalLike, saleQty: DecimalLike, returnQty: DecimalLike): Decimal {
  const qty = dec(saleQty);
  if (qty.lte(0)) return ZERO;
  if (dec(returnQty).equals(qty)) return roundMoney(saleLineTotal);
  return roundMoney(dec(saleLineTotal).times(dec(returnQty)).div(qty));
}

/** Pieces of a sale line still returnable: sold - already returned (approved or pending). */
export function returnableQuantity(sold: DecimalLike, alreadyReturned: DecimalLike): Decimal {
  const left = dec(sold).minus(dec(alreadyReturned));
  return left.isNegative() ? ZERO : left;
}

// ---------------------------------------------------------------------------------------------
// Zod building blocks shared by the module forms
// ---------------------------------------------------------------------------------------------

export const entryDateSchema = z
  .string()
  .trim()
  .refine(isValidDateKey, "Enter a valid date (YYYY-MM-DD)");

export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .optional()
    .transform((v) => (v ? v : undefined));

export const batchSchema = z
  .string()
  .trim()
  .max(60, "Batch is at most 60 characters")
  .optional()
  .transform((v) => (v ?? "").toUpperCase());

/** New entries are always in pieces. Box and sq ft stay in the database enum for older entries. */
export const entryUnitSchema = z.literal("PIECE");
export const paymentMethodSchema = z.enum(PAYMENT_METHODS);
export { moneyAmountSchema, quantitySchema };

/** Optional money input: blank means 0. */
export const optionalMoneySchema = z
  .union([z.string(), z.number(), z.undefined(), z.null()])
  .transform((v) => (v === undefined || v === null || String(v).trim() === "" ? "0" : String(v)))
  .pipe(moneyAmountSchema);

/** Throws when the same variant + batch (+ extra key) appears twice in one document. */
export function assertNoDuplicateLines(lines: Array<{ key: string; label: string }>): void {
  const seen = new Set<string>();
  for (const l of lines) {
    if (seen.has(l.key)) {
      throw new UserFacingError(`${l.label} appears twice. Combine it into one line.`);
    }
    seen.add(l.key);
  }
}

/** "300 sq ft" for the pieces of a SQFT-priced line, else null. */
export function sqftNote(pieces: DecimalLike, basis: PriceBasis, unitsPerBox: DecimalLike, sqftPerBox: DecimalLike): string | null {
  if (basis !== "SQFT") return null;
  const n = sqftOf(pieces, unitsPerBox, sqftPerBox).toDecimalPlaces(2).toNumber();
  return `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} sq ft`;
}
