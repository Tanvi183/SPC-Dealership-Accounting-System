import { describe, expect, it } from "vitest";
import { deliveryCostSchema } from "./stock-in";

describe("deliveryCostSchema", () => {
  it("accepts a category and an amount, defaulting to cash", () => {
    const r = deliveryCostSchema.safeParse({ categoryId: "cat1", amount: "1500" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.method).toBe("CASH");
  });
  it("rejects a missing category or a zero amount", () => {
    expect(deliveryCostSchema.safeParse({ categoryId: "", amount: "100" }).success).toBe(false);
    expect(deliveryCostSchema.safeParse({ categoryId: "cat1", amount: "0" }).success).toBe(false);
  });
});
