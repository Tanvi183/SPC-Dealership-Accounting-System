import { describe, expect, it } from "vitest";
import { resolveRangeKeys } from "./report-range";

describe("resolveRangeKeys", () => {
  const today = "2026-12-03";
  it("resolves presets", () => {
    expect(resolveRangeKeys("today", undefined, undefined, today)).toMatchObject({ from: today, to: today });
    expect(resolveRangeKeys("month", undefined, undefined, today)).toMatchObject({ from: "2026-12-01", to: today });
    expect(resolveRangeKeys("year", undefined, undefined, today)).toMatchObject({ from: "2026-01-01", to: today });
    expect(resolveRangeKeys("all", undefined, undefined, today)).toMatchObject({ from: "", to: "" });
  });

  it("falls back for unknown presets and swaps reversed custom dates", () => {
    expect(resolveRangeKeys("bogus", undefined, undefined, today, "all").preset).toBe("all");
    expect(resolveRangeKeys("custom", "2026-11-30", "2026-11-01", today)).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    expect(resolveRangeKeys("custom", "nope", undefined, today)).toMatchObject({ from: "2026-12-01", to: today });
  });
});
