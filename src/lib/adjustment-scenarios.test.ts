import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { SCENARIO_KEYS, describeAdjustment, editorSide, expandScenario, isDefaultReason } from "./adjustment-scenarios";

const line = { bucket: "SELLABLE" as const, direction: "REMOVE" as const, boxCost: "475", quantity: "10" };
const sides = (s: Parameters<typeof expandScenario>[0]) => expandScenario(s, [line]).map((l) => `${l.bucket}:${l.direction}:${l.boxCost}`);

describe("adjustment scenarios", () => {
  it("turns each product into the right ledger lines", () => {
    expect(sides("DAMAGED")).toEqual(["SELLABLE:REMOVE:", "DAMAGED:ADD:"]);
    expect(sides("REPLACED")).toEqual(["DAMAGED:REMOVE:", "SELLABLE:ADD:475"]);
    expect(sides("DISCARD")).toEqual(["DAMAGED:REMOVE:"]);
    expect(sides("MISSING")).toEqual(["SELLABLE:REMOVE:"]);
    expect(sides("FOUND")).toEqual(["SELLABLE:ADD:475"]);
  });

  it("keeps the quantity on every line it makes", () => {
    expect(expandScenario("REPLACED", [line]).every((l) => l.quantity === "10")).toBe(true);
  });

  it("edits the Sellable side when there is one", () => {
    expect(editorSide("REPLACED")).toEqual({ bucket: "SELLABLE", direction: "ADD" });
    expect(editorSide("DISCARD")).toEqual({ bucket: "DAMAGED", direction: "REMOVE" });
  });

  it("names saved adjustments by their lines", () => {
    const q = (n: number) => new Prisma.Decimal(n);
    expect(describeAdjustment([{ bucket: "SELLABLE", quantity: q(-5) }, { bucket: "DAMAGED", quantity: q(5) }])).toBe("Damaged in stock");
    expect(describeAdjustment([{ bucket: "DAMAGED", quantity: q(-5) }, { bucket: "SELLABLE", quantity: q(5) }])).toBe("Replaced by company");
    expect(describeAdjustment([{ bucket: "SELLABLE", quantity: q(-5) }])).toBe("Missing or short");
    expect(describeAdjustment([{ bucket: "SELLABLE", quantity: q(5) }], true)).toBe("Opening stock");
    expect(describeAdjustment([{ bucket: "SELLABLE", quantity: q(5) }, { bucket: "SELLABLE", quantity: q(-1) }])).toBeNull();
  });

  it("knows the reasons it fills in", () => {
    expect(SCENARIO_KEYS.length).toBe(5);
    expect(isDefaultReason("Replaced by company")).toBe(true);
    expect(isDefaultReason("2 boxes cracked")).toBe(false);
  });
});
