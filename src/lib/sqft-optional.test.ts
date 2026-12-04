import { describe, expect, it } from "vitest";
import { createVariantSchema, sqftPerBoxSchema } from "./validators";

describe("sq ft per box is optional (stock is kept in pieces)", () => {
  it("blank or missing means 1 (not measured)", () => {
    expect(sqftPerBoxSchema.parse("")).toBe(1);
    expect(sqftPerBoxSchema.parse(null)).toBe(1);
    expect(sqftPerBoxSchema.parse(undefined)).toBe(1);
  });

  it("still accepts a real size and refuses nonsense", () => {
    expect(sqftPerBoxSchema.parse("23.68")).toBe(23.68);
    expect(sqftPerBoxSchema.safeParse("-2").success).toBe(false);
    expect(sqftPerBoxSchema.safeParse("abc").success).toBe(false);
  });

  it("a new variant can be created without it", () => {
    const r = createVariantSchema.safeParse({ productId: "p1", sku: "test001-lw", unitsPerBox: "12", purchasePrice: "1950", sellingPrice: "3450" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.sqftPerBox).toBe(1);
  });
});
