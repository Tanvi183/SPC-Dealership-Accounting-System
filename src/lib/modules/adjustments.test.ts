import { describe, expect, it } from "vitest";
import { adjustmentSchema } from "./adjustments";

const line = (direction: "ADD" | "REMOVE", extra: Record<string, unknown> = {}) => ({
  variantId: "v1",
  bucket: "SELLABLE",
  direction,
  unit: "PIECE",
  quantity: "320",
  ...extra,
});
const base = { date: "2026-12-07", reason: "Opening stock" };

describe("adjustmentSchema", () => {
  it("is a normal adjustment unless marked as opening stock", () => {
    const r = adjustmentSchema.safeParse({ ...base, lines: [line("REMOVE")] });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.opening).toBe(false);
  });

  it("accepts opening stock that only adds, with or without a cost", () => {
    const r = adjustmentSchema.safeParse({ ...base, opening: true, lines: [line("ADD"), line("ADD", { variantId: "v2", boxCost: "475" })] });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.opening).toBe(true);
      expect(r.data.lines[0]!.boxCost).toBeUndefined();
      expect(r.data.lines[1]!.boxCost?.toString()).toBe("475");
    }
  });

  it("refuses opening stock that removes anything", () => {
    const r = adjustmentSchema.safeParse({ ...base, opening: true, lines: [line("ADD"), line("REMOVE", { variantId: "v2" })] });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]!.message).toMatch(/Opening stock can only add/);
  });
});
