import { describe, expect, it } from "vitest";
import { billedQuantity, lineValue, pricePerPiece, sqftNote, sqftOf } from "./lines";

// 12 pieces per box, 2.5 sq ft per piece -> 30 sq ft per box.
const box = { unitsPerBox: 12, sqftPerBox: 30 };

describe("pricing per sq ft", () => {
  it("bills pieces x sq ft per piece", () => {
    expect(sqftOf(120, box.unitsPerBox, box.sqftPerBox).toString()).toBe("300");
    expect(billedQuantity(120, "SQFT", box.unitsPerBox, box.sqftPerBox).toString()).toBe("300");
    expect(lineValue(80, billedQuantity(120, "SQFT", box.unitsPerBox, box.sqftPerBox)).toString()).toBe("24000");
  });

  it("keeps per piece pricing unchanged", () => {
    expect(billedQuantity(120, "PIECE", box.unitsPerBox, box.sqftPerBox).toString()).toBe("120");
    expect(lineValue(200, 120).toString()).toBe("24000");
  });

  it("rounds the line once, not per piece", () => {
    // 7 pieces x 1.96 sq ft = 13.72 sq ft at 83.33/sq ft = 1143.2876 -> 1143.29
    const q = billedQuantity(7, "SQFT", 10, 19.6);
    expect(lineValue("83.33", q).toString()).toBe("1143.29");
  });

  it("turns a per sq ft cost into a per piece cost", () => {
    expect(pricePerPiece(80, "SQFT", box.unitsPerBox, box.sqftPerBox).toString()).toBe("200");
    expect(pricePerPiece(195, "PIECE", box.unitsPerBox, box.sqftPerBox).toString()).toBe("195");
  });

  it("labels sq ft only for sq ft lines", () => {
    expect(sqftNote(120, "SQFT", 12, 30)).toBe("300 sq ft");
    expect(sqftNote(120, "PIECE", 12, 30)).toBeNull();
  });
});
