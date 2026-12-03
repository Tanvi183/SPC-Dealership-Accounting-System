import { describe, expect, it } from "vitest";
import {
  UPDATE_KEYS,
  changedKeys,
  describeConflicts,
  findConflicts,
  mergeAttributes,
  validateAttributes,
} from "./change-requests";

const keys = UPDATE_KEYS.UPDATE_VARIANT;
const base = {
  sku: "SPC-001",
  unitsPerBox: "10",
  sqftPerBox: "21.5",
  purchasePrice: "900",
  sellingPrice: "1200",
  lowStockLevel: "5",
  attributes: { color: "Oak" },
};

describe("catalog change requests", () => {
  it("applies only the fields the Manager changed, comparing numbers by value", () => {
    const proposed = { ...base, sellingPrice: "1250.00", purchasePrice: "900.00", attributes: { color: "Oak" } };
    expect(changedKeys(keys, proposed, base)).toEqual(["sellingPrice"]);
  });

  it("treats every proposed field as changed for old requests without a base", () => {
    expect(changedKeys(keys, { sellingPrice: "1250" }, undefined)).toEqual(["sellingPrice"]);
  });

  it("keeps a newer Admin edit to another field (no conflict)", () => {
    const proposed = { ...base, sellingPrice: "1250" };
    const current = { ...base, sku: "SPC-001-B" }; // Admin renamed the SKU meanwhile
    const changed = changedKeys(keys, proposed, base);
    expect(findConflicts(changed, current, base, proposed)).toEqual([]);
  });

  it("refuses when the same field changed since the request", () => {
    const proposed = { ...base, sellingPrice: "1250" };
    const current = { ...base, sellingPrice: "1300" };
    const conflicts = findConflicts(changedKeys(keys, proposed, base), current, base, proposed);
    expect(conflicts).toEqual([{ key: "sellingPrice", now: "1300", was: "1200" }]);
    expect(describeConflicts(conflicts)).toMatch(/out of date: sellingPrice \(was 1200 when requested, now 1300\)/);
  });

  it("is not a conflict when the field already holds the proposed value", () => {
    const proposed = { ...base, sellingPrice: "1250" };
    const current = { ...base, sellingPrice: "1250.0" };
    expect(findConflicts(["sellingPrice"], current, base, proposed)).toEqual([]);
  });

  it("validates attributes against the category's current fields", () => {
    const defs = [
      { key: "color", label: "Color", type: "text" as const, required: true },
      { key: "thickness", label: "Thickness", type: "number" as const },
    ];
    expect(validateAttributes(defs, { color: "Oak" }, "SPC")).toBeNull();
    expect(validateAttributes(defs, {}, "SPC")).toMatch(/"Color" is required for SPC/);
    expect(validateAttributes(defs, { color: "Oak", thickness: "4mm" }, "SPC")).toMatch(/valid number/);
  });

  it("keeps legacy attribute keys and drops cleared category fields when merging", () => {
    const defs = [{ key: "color", label: "Color" }, { key: "finish", label: "Finish" }];
    expect(mergeAttributes(defs, { color: "Oak", finish: "Matte", legacy: "x" }, { color: "Walnut" })).toEqual({
      legacy: "x",
      color: "Walnut",
    });
  });
});
