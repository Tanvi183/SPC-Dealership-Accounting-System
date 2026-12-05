import { describe, expect, it } from "vitest";
import { boxesLabel, duplicateLineKeys, newLine } from "./form-kit";
import type { VariantOption } from "@/lib/variant-options";

const variant = (id: string) => ({ id, sku: id, unitsPerBox: 12, sqftPerBox: 30, priceBasis: "SQFT", batches: [] }) as unknown as VariantOption;

describe("boxesLabel", () => {
  it("splits pieces into boxes and loose pieces", () => {
    expect(boxesLabel(20000, 12)).toBe("1,666 boxes + 8 pcs");
    expect(boxesLabel(24, 12)).toBe("2 boxes");
    expect(boxesLabel(12, 12)).toBe("1 box");
  });
  it("is empty when not sold in boxes or less than one box", () => {
    expect(boxesLabel(100, 1)).toBeNull();
    expect(boxesLabel(5, 12)).toBeNull();
    expect(boxesLabel(0, 12)).toBeNull();
  });
});

describe("duplicateLineKeys", () => {
  it("flags a repeated product + batch and points to the first line", () => {
    const a = newLine({ variant: variant("v1"), batch: "B1" });
    const b = newLine({ variant: variant("v2"), batch: "B1" });
    const c = newLine({ variant: variant("v1"), batch: "B1" });
    const d = newLine({ variant: variant("v1"), batch: "B2" });
    const dups = duplicateLineKeys([a, b, c, d], "stock-in");
    expect([...dups.entries()]).toEqual([[c.key, 1]]);
  });
  it("ignores empty lines", () => {
    expect(duplicateLineKeys([newLine(), newLine()], "sale").size).toBe(0);
  });
  it("treats sellable and damaged adjustments of the same product as different", () => {
    const a = newLine({ variant: variant("v1"), bucket: "SELLABLE" });
    const b = newLine({ variant: variant("v1"), bucket: "DAMAGED" });
    expect(duplicateLineKeys([a, b], "adjustment").size).toBe(0);
  });
});
