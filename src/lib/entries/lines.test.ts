import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { landedUnitCosts, lineValue, resolveQuantity, returnLineValue, returnableQuantity } from "./lines";

const tile = { id: "v1", sku: "TILE-60", unitsPerBox: new Prisma.Decimal(4), sqftPerBox: new Prisma.Decimal(15.5) };

describe("resolveQuantity", () => {
  it("converts boxes, pieces and sq ft to whole pieces", () => {
    expect(resolveQuantity(tile, "BOX", "2.5").quantity.toString()).toBe("10");
    expect(resolveQuantity(tile, "PIECE", "7").quantity.toString()).toBe("7");
    // 20 sq ft at 15.5 sq ft per 4-piece box = 5.16 pieces, rounded up
    expect(resolveQuantity(tile, "SQFT", "20").quantity.toString()).toBe("6");
  });

  it("names the SKU when the quantity is not whole pieces", () => {
    expect(() => resolveQuantity(tile, "BOX", "0.3")).toThrow(/TILE-60/);
    expect(() => resolveQuantity(tile, "PIECE", "0")).toThrow(/greater than zero/);
  });
});

describe("line values", () => {
  it("prices pieces at the per-piece price", () => {
    expect(lineValue("100", "23").toFixed(2)).toBe("2300.00");
    expect(lineValue("70.83", "3").toFixed(2)).toBe("212.49");
  });

  it("allocates transport by value and the costs add back up", () => {
    const lines = [
      { lineTotal: "3000", quantity: "30" },
      { lineTotal: "1000", quantity: "10" },
    ];
    const costs = landedUnitCosts(lines, "400");
    expect(costs.map((c) => c.toString())).toEqual(["110", "110"]);
  });

  it("splits transport by pieces when every line is free", () => {
    const costs = landedUnitCosts(
      [
        { lineTotal: "0", quantity: "1" },
        { lineTotal: "0", quantity: "3" },
      ],
      "100"
    );
    expect(costs.map((c) => c.toString())).toEqual(["25", "25"]);
  });

  it("credits a full return exactly and a part return pro rata", () => {
    expect(returnLineValue("999.99", "3", "3").toString()).toBe("999.99");
    expect(returnLineValue("1000", "4", "1").toString()).toBe("250");
    expect(returnableQuantity("10", "12").toString()).toBe("0");
  });
});
