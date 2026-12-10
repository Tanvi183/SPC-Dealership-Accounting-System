import { describe, expect, it } from "vitest";
import {
  calculateCustomerDue,
  calculatePartnerShare,
  calculateProfitSummary,
  calculateStockFromMovements,
  calculateSupplierPayable,
  calculateWeightedAverageCost,
  convertToPieces,
  distributeProfitToPartners,
  boxNote,
  formatPieces,
  formatLowStockLevel,
  formatStockForAlert,
  isLowStock,
  isVariantLow,
  lowStockUnit,
  pricePerPiece,
  splitPieces,
} from "./ledger";
import { allocateProportionally, dec, roundMoney, sum } from "./money";
import { moneyAmountSchema, quantitySchema } from "./validators";

const s = (d: { toFixed: (dp: number) => string }, dp = 2) => d.toFixed(dp);

describe("Exact money arithmetic (no float drift)", () => {
  it("adds 0.1 + 0.2 exactly, unlike JavaScript numbers", () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(sum([0.1, 0.2]).equals(dec("0.3"))).toBe(true);
  });

  it("does not drift when summing many invoice lines", () => {
    const lines = Array.from({ length: 1000 }, () => "1234.11");
    let floatTotal = 0;
    for (const l of lines) floatTotal += Number(l);
    expect(floatTotal).not.toBe(1234110);
    expect(sum(lines).toFixed(2)).toBe("1234110.00");
  });

  it("rounds money half-up to 2 dp", () => {
    expect(roundMoney("2.345").toFixed(2)).toBe("2.35");
    expect(roundMoney("2.344").toFixed(2)).toBe("2.34");
    expect(roundMoney("-2.345").toFixed(2)).toBe("-2.35");
  });

  it("allocates without losing or inventing a paisa", () => {
    const parts = allocateProportionally("100", [1, 1, 1]);
    expect(parts.map((p) => s(p))).toEqual(["33.34", "33.33", "33.33"]);
    expect(sum(parts).toFixed(2)).toBe("100.00");

    const loss = allocateProportionally("-100.01", [50, 30, 20]);
    expect(sum(loss).toFixed(2)).toBe("-100.01");
  });

  it("parses money and quantity input as exact decimals, rejecting extra precision", () => {
    expect(moneyAmountSchema.parse("1250.50").toFixed(2)).toBe("1250.50");
    expect(moneyAmountSchema.safeParse("12.345").success).toBe(false);
    expect(moneyAmountSchema.safeParse("-5").success).toBe(false);
    expect(moneyAmountSchema.safeParse("1e3").success).toBe(false);
    expect(quantitySchema.parse("2.5").toString()).toBe("2.5");
    expect(quantitySchema.safeParse("0").success).toBe(false);
    expect(quantitySchema.safeParse("1.23456").success).toBe(false);
  });
});

describe("Ledger, unit conversion & financial formulas (Section 5)", () => {
  it("converts BOX, PIECE and SQFT entry to whole pieces (the ledger unit)", () => {
    const config = { unitsPerBox: 10, sqftPerBox: 25 };
    expect(convertToPieces(5, "BOX", config).toString()).toBe("50");
    expect(convertToPieces("1.5", "BOX", config).toString()).toBe("15");
    expect(convertToPieces(25, "PIECE", config).toString()).toBe("25");
    expect(convertToPieces(50, "SQFT", config).toString()).toBe("20");
    // 10 sq ft at 2.5 sq ft per piece -> 4 pieces; 11 sq ft -> 4.4 -> rounded UP to 5
    expect(convertToPieces(11, "SQFT", config).toString()).toBe("5");
    expect(convertToPieces(10, "SQFT", { unitsPerBox: 10, sqftPerBox: "23.68" }).toString()).toBe("5");

    expect(() => convertToPieces("2.5", "PIECE", config)).toThrow(/whole number/);
    expect(() => convertToPieces("0.25", "BOX", config)).toThrow(/not a whole number of pieces/);
    expect(() => convertToPieces(1, "BOX", { unitsPerBox: "2.5", sqftPerBox: 1 })).toThrow(/Pieces per box/);
  });

  it("never drifts: selling one piece at a time empties a box exactly", () => {
    const config = { unitsPerBox: 7, sqftPerBox: "17.5" };
    let stock = convertToPieces(1, "BOX", config);
    for (let i = 0; i < 7; i++) stock = stock.minus(convertToPieces(1, "PIECE", config));
    expect(stock.toString()).toBe("0");
  });

  it("shows stock in pieces (box count only as a note) and checks low stock in pieces", () => {
    const config = { unitsPerBox: 10, sqftPerBox: 25 };
    const out = splitPieces(23, config);
    expect([out.boxes, out.loosePieces, out.boxesExact, out.sqft].map((d) => d.toString())).toEqual([
      "2",
      "3",
      "2.3",
      "57.5",
    ]);
    expect(formatPieces(23)).toBe("23 pcs");
    expect(formatPieces(1250)).toBe("1,250 pcs");
    expect(formatPieces(0)).toBe("0 pcs");
    // the box count is only a reference note
    expect(boxNote(23, config)).toBe("≈ 2 box + 3 pcs");
    expect(boxNote(20, config)).toBe("≈ 2 box");
    expect(boxNote(9, config)).toBeNull();
    expect(boxNote(50, { unitsPerBox: 1 })).toBeNull();
    expect(boxNote(50, { unitsPerBox: "2.5" })).toBeNull();
    expect(pricePerPiece("2500", config).toString()).toBe("250");
    expect(pricePerPiece("1000", { unitsPerBox: 3, sqftPerBox: 1 }).toString()).toBe("333.3333");
    // low-stock level is in pieces
    expect(isLowStock(30, 30)).toBe(true);
    expect(isLowStock(31, 30)).toBe(false);
  });

  it("checks the low-stock alert in sq ft when the product has coverage, else in pieces", () => {
    // 12 pcs/box at 2.5 sq ft per piece = 30 sq ft per box.
    const tile = { unitsPerBox: 12, sqftPerBox: 30, lowStockLevel: 100 };
    expect(lowStockUnit(tile)).toBe("SQFT");
    expect(isVariantLow(40, tile)).toBe(true); // 100 sq ft
    expect(isVariantLow(41, tile)).toBe(false); // 102.5 sq ft
    expect(formatLowStockLevel(tile)).toBe("100 sq ft");
    expect(formatStockForAlert(19, tile)).toBe("47.5 sq ft (19 pcs)");
    // Coverage left blank is stored as 1: the alert stays in pieces.
    const plain = { unitsPerBox: 12, sqftPerBox: 1, lowStockLevel: 50 };
    expect(lowStockUnit(plain)).toBe("PIECE");
    expect(isVariantLow(50, plain)).toBe(true);
    expect(isVariantLow(51, plain)).toBe(false);
    expect(formatLowStockLevel(plain)).toBe("50 pcs");
    expect(formatStockForAlert(19, plain)).toBe("19 pcs");
  });

  it("computes sellable and damaged stock from approved movements", () => {
    const summary = calculateStockFromMovements([
      { quantity: 100, bucket: "SELLABLE" }, // Stock In
      { quantity: -35, bucket: "SELLABLE" }, // Sale
      { quantity: 5, bucket: "SELLABLE" }, // Good return
      { quantity: 2, bucket: "DAMAGED" }, // Damaged return
      { quantity: "-3.1", bucket: "SELLABLE" }, // Adjustment shortage
      { quantity: "0.1", bucket: "SELLABLE" },
    ]);

    expect(summary.sellable.toString()).toBe("67");
    expect(summary.damaged.toString()).toBe("2");
    expect(summary.total.toString()).toBe("69");
  });

  it("calculates weighted average cost including landed transport cost", () => {
    // 10 boxes @ 2800 = 28,000; incoming 10 boxes @ 3000 + 2000 transport = 32,000 -> 60,000 / 20 = 3000
    const avg = calculateWeightedAverageCost({
      existingQty: 10,
      existingAvgCost: 2800,
      incomingQty: 10,
      incomingUnitCost: 3000,
      allocatedTransportCost: 2000,
    });
    expect(s(avg, 4)).toBe("3000.0000");

    // Non-terminating division is rounded to 4 dp, not left as a float tail
    const thirds = calculateWeightedAverageCost({
      existingQty: 1,
      existingAvgCost: 100,
      incomingQty: 2,
      incomingUnitCost: 100,
      allocatedTransportCost: 1,
    });
    expect(thirds.toString()).toBe("100.3333");
  });

  it("computes gross profit, net profit, and partner profit shares", () => {
    const profit = calculateProfitSummary({
      totalSales: 500000,
      costOfGoodsSold: 340000,
      returnsImpact: 10000,
      totalExpenses: 50000,
    });

    expect(s(profit.grossProfit)).toBe("150000.00");
    expect(s(profit.netProfit)).toBe("100000.00");
    expect(s(calculatePartnerShare(profit.netProfit, 60))).toBe("60000.00");
    expect(s(calculatePartnerShare(profit.netProfit, 40))).toBe("40000.00");
  });

  it("distributes profit across partners so shares add up exactly", () => {
    const shares = distributeProfitToPartners("100000.00", ["33.33", "33.33", "33.34"]);
    expect(sum(shares).toFixed(2)).toBe("100000.00");

    const odd = distributeProfitToPartners("1000.01", [50, 50]);
    expect(odd.map((d) => s(d))).toEqual(["500.01", "500.00"]);
    expect(() => distributeProfitToPartners(1000, [60, 30])).toThrow(/total 100/);
  });

  it("calculates customer due and supplier payable balances", () => {
    expect(
      s(
        calculateCustomerDue({
          openingBalance: 10000,
          totalInvoiced: 120000,
          totalPaid: 85000,
          totalCredits: 5000,
        })
      )
    ).toBe("40000.00");

    expect(
      s(
        calculateSupplierPayable({
          openingBalance: 50000,
          totalPurchased: 300000,
          totalPaid: 200000,
        })
      )
    ).toBe("150000.00");
  });
});
