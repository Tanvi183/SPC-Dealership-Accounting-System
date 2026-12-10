import { UserFacingError } from "./errors";
import {
  Decimal,
  type DecimalLike,
  ZERO,
  allocateProportionally,
  dec,
  roundMoney,
  roundQty,
  roundUnitCost,
} from "./money";

/**
 * Pure ledger and accounting formulas (System Design, Section 5). All inputs and outputs are
 * exact Decimals — see src/lib/money.ts for why floats must not be used for money or quantity.
 */

export type UnitType = "BOX" | "PIECE" | "SQFT";

export interface UnitConversionConfig {
  unitsPerBox: DecimalLike;
  sqftPerBox: DecimalLike;
}

export interface StockMovementInput {
  quantity: DecimalLike;
  bucket: "SELLABLE" | "DAMAGED";
}

function piecesPerBox(config: UnitConversionConfig): Decimal {
  const perBox = dec(config.unitsPerBox);
  if (perBox.lt(1) || !perBox.isInteger()) {
    throw new UserFacingError("Pieces per box must be a whole number of at least 1.");
  }
  return perBox;
}

/**
 * Converts an entered quantity to the ledger unit: whole PIECES (docs/BUILD_PLAN.md).
 * - BOX: boxes x pieces per box; must come out whole (1.5 boxes of 10 pcs = 15 pcs is fine).
 * - PIECE: must be whole.
 * - SQFT: rounded UP to whole pieces (part of a plank cannot be sold); show the result to the user.
 */
export function convertToPieces(
  quantity: DecimalLike,
  unit: UnitType,
  config: UnitConversionConfig
): Decimal {
  const q = dec(quantity);
  if (q.isNegative()) throw new UserFacingError("Quantity cannot be negative.");
  const perBox = piecesPerBox(config);
  switch (unit) {
    case "BOX": {
      const pieces = q.times(perBox);
      if (!pieces.isInteger()) {
        throw new UserFacingError(`${q.toString()} box(es) is not a whole number of pieces (1 box = ${perBox.toString()} pcs).`);
      }
      return pieces;
    }
    case "PIECE":
      if (!q.isInteger()) throw new UserFacingError("Pieces must be a whole number.");
      return q;
    case "SQFT": {
      const sqftPerBox = dec(config.sqftPerBox);
      if (sqftPerBox.lte(0)) throw new UserFacingError("Sq ft per box must be positive.");
      return q.times(perBox).div(sqftPerBox).toDecimalPlaces(0, Decimal.ROUND_UP);
    }
  }
}

/** Splits a piece count for display: whole boxes, loose pieces, and the sq ft it covers (2 dp). */
export function splitPieces(pieces: DecimalLike, config: UnitConversionConfig) {
  const p = dec(pieces);
  const perBox = piecesPerBox(config);
  const sign = p.isNegative() ? -1 : 1;
  const abs = p.abs();
  const boxes = abs.div(perBox).floor();
  const loose = abs.minus(boxes.times(perBox));
  return {
    pieces: p,
    boxes: boxes.times(sign),
    loosePieces: loose.times(sign),
    /** Fractional box count, for thresholds and totals. */
    boxesExact: roundQty(p.div(perBox)),
    sqft: roundMoney(p.div(perBox).times(dec(config.sqftPerBox))),
  };
}

/** Stock and quantities are always shown in pieces: "1,250 pcs". */
export function formatPieces(pieces: DecimalLike): string {
  return `${dec(pieces).toNumber().toLocaleString("en-US", { maximumFractionDigits: 4 })} pcs`;
}

/**
 * Optional reference note for people who think in boxes: "≈ 104 box + 2 pcs". Null when a box is
 * one piece, the variant's pieces-per-box is invalid, or there is less than one box.
 */
export function boxNote(pieces: DecimalLike, config: Pick<UnitConversionConfig, "unitsPerBox">): string | null {
  if (!hasValidUnitsPerBox(config)) return null;
  const perBox = dec(config.unitsPerBox);
  const abs = dec(pieces).abs();
  if (perBox.lte(1) || abs.lt(perBox)) return null;
  const boxes = abs.div(perBox).floor();
  const loose = abs.minus(boxes.times(perBox));
  return `≈ ${boxes.toNumber().toLocaleString("en-US")} box${loose.isZero() ? "" : ` + ${loose.toString()} pcs`}`;
}

/** False for legacy variants whose pieces-per-box is fractional or below 1 (they need an Admin fix). */
export function hasValidUnitsPerBox(config: Pick<UnitConversionConfig, "unitsPerBox">): boolean {
  const perBox = dec(config.unitsPerBox);
  return perBox.gte(1) && perBox.isInteger();
}

/** Price per piece from a per-box price, 4 dp (line totals are rounded to money separately). */
export function pricePerPiece(boxPrice: DecimalLike, config: UnitConversionConfig): Decimal {
  return roundUnitCost(dec(boxPrice).div(piecesPerBox(config)));
}

/** True when a stock quantity is at or below a low-stock level in the same unit. */
export function isLowStock(quantity: DecimalLike, lowStockLevel: DecimalLike): boolean {
  return dec(quantity).lte(dec(lowStockLevel));
}

type LowStockConfig = { unitsPerBox: DecimalLike; sqftPerBox: DecimalLike };

/**
 * A variant's low-stock level is in SQ FT when it has a coverage figure, else in pieces (no
 * coverage is stored as sqftPerBox = 1, the same rule the product form uses to hide it).
 */
export function lowStockUnit(v: LowStockConfig): "SQFT" | "PIECE" {
  return dec(v.sqftPerBox).eq(1) || dec(v.unitsPerBox).lte(0) ? "PIECE" : "SQFT";
}

/** Sellable pieces expressed in the variant's low-stock unit (sq ft or pieces). */
export function stockInAlertUnit(pieces: DecimalLike, v: LowStockConfig): Decimal {
  if (lowStockUnit(v) === "PIECE") return dec(pieces);
  return dec(pieces).times(dec(v.sqftPerBox)).div(dec(v.unitsPerBox));
}

/** True when sellable pieces are at or below the variant's low-stock level, in its own unit. */
export function isVariantLow(pieces: DecimalLike, v: LowStockConfig & { lowStockLevel: DecimalLike }): boolean {
  return isLowStock(stockInAlertUnit(pieces, v), v.lowStockLevel);
}

/** "48 sq ft (19 pcs)" for sq-ft-alert variants, else "19 pcs". */
export function formatStockForAlert(pieces: DecimalLike, v: LowStockConfig): string {
  if (lowStockUnit(v) === "PIECE") return formatPieces(pieces);
  const sqft = stockInAlertUnit(pieces, v).toNumber().toLocaleString("en-US", { maximumFractionDigits: 2 });
  return `${sqft} sq ft (${formatPieces(pieces)})`;
}

/** "120 sq ft" or "50 pcs": a low-stock level in its own unit. */
export function formatLowStockLevel(v: LowStockConfig & { lowStockLevel: DecimalLike }): string {
  const n = dec(v.lowStockLevel).toNumber().toLocaleString("en-US", { maximumFractionDigits: 2 });
  return lowStockUnit(v) === "SQFT" ? `${n} sq ft` : `${n} pcs`;
}

/** Sellable and damaged balances, strictly the sum of approved ledger movements. */
export function calculateStockFromMovements(movements: StockMovementInput[]) {
  let sellable = ZERO;
  let damaged = ZERO;

  for (const m of movements) {
    if (m.bucket === "SELLABLE") {
      sellable = sellable.plus(dec(m.quantity));
    } else if (m.bucket === "DAMAGED") {
      damaged = damaged.plus(dec(m.quantity));
    }
  }

  return {
    sellable: roundQty(sellable),
    damaged: roundQty(damaged),
    total: roundQty(sellable.plus(damaged)),
  };
}

/**
 * New weighted average cost per base unit after an approved Stock In, including allocated
 * landed (transport/unloading) cost. Rounded to 4 dp so per-box costs stay precise.
 */
export function calculateWeightedAverageCost(params: {
  existingQty: DecimalLike;
  existingAvgCost: DecimalLike;
  incomingQty: DecimalLike;
  incomingUnitCost: DecimalLike;
  allocatedTransportCost?: DecimalLike;
}): Decimal {
  const incomingQty = dec(params.incomingQty);
  if (incomingQty.lte(0)) {
    throw new Error("Incoming quantity must be positive");
  }

  const existingQty = clampToZero(dec(params.existingQty));
  const existingValue = existingQty.times(dec(params.existingAvgCost));
  const incomingValue = incomingQty
    .times(dec(params.incomingUnitCost))
    .plus(dec(params.allocatedTransportCost ?? 0));
  const totalQty = existingQty.plus(incomingQty);

  return roundUnitCost(existingValue.plus(incomingValue).div(totalQty));
}

function clampToZero(value: Decimal): Decimal {
  return value.isNegative() ? ZERO : value;
}

/**
 * Profit formula from Section 4.9:
 * Net profit = Sales - Cost of goods sold - Returns impact - Expenses
 */
export function calculateProfitSummary(params: {
  totalSales: DecimalLike;
  costOfGoodsSold: DecimalLike;
  returnsImpact: DecimalLike;
  totalExpenses: DecimalLike;
}) {
  const grossProfit = roundMoney(
    dec(params.totalSales).minus(dec(params.costOfGoodsSold)).minus(dec(params.returnsImpact))
  );
  const netProfit = roundMoney(grossProfit.minus(dec(params.totalExpenses)));
  return { grossProfit, netProfit };
}

/** One partner's profit share (net profit x share %), 2 dp. */
export function calculatePartnerShare(netProfit: DecimalLike, sharePercent: DecimalLike): Decimal {
  const pct = dec(sharePercent);
  if (pct.isNegative() || pct.gt(100)) {
    throw new Error("Share percentage must be between 0 and 100");
  }
  return roundMoney(dec(netProfit).times(pct).div(100));
}

/**
 * Splits net profit across all partners so the shares add up to exactly the net profit
 * (no paisa lost or created by rounding). Share percentages must total 100.
 */
export function distributeProfitToPartners(
  netProfit: DecimalLike,
  sharePercents: DecimalLike[]
): Decimal[] {
  const totalPct = sharePercents.reduce<Decimal>((acc, p) => acc.plus(dec(p)), ZERO);
  if (!totalPct.equals(100)) {
    throw new Error(`Partner share percentages must total 100 (got ${totalPct.toString()})`);
  }
  return allocateProportionally(netProfit, sharePercents);
}

/** Customer due = opening balance + approved invoices - approved payments - credit notes. */
export function calculateCustomerDue(params: {
  openingBalance: DecimalLike;
  totalInvoiced: DecimalLike;
  totalPaid: DecimalLike;
  totalCredits: DecimalLike;
}): Decimal {
  return roundMoney(
    dec(params.openingBalance)
      .plus(dec(params.totalInvoiced))
      .minus(dec(params.totalPaid))
      .minus(dec(params.totalCredits))
  );
}

/** Supplier payable = opening balance + approved stock-in value - approved payments made. */
export function calculateSupplierPayable(params: {
  openingBalance: DecimalLike;
  totalPurchased: DecimalLike;
  totalPaid: DecimalLike;
}): Decimal {
  return roundMoney(
    dec(params.openingBalance).plus(dec(params.totalPurchased)).minus(dec(params.totalPaid))
  );
}
