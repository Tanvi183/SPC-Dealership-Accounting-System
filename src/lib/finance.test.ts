import { describe, expect, it } from "vitest";
import { computeCustomerDue, computeProfit, splitProfit } from "./finance";

describe("computeProfit", () => {
  it("nets returns, returned cost, adjustments and expenses", () => {
    const r = computeProfit({ sales: "10000", returnsValue: "1000", costOfGoodsSold: "6000", returnedCost: "600", adjustments: "-200", expenses: "1500" });
    expect(r.netSales.toString()).toBe("9000");
    expect(r.netCost.toString()).toBe("5400");
    expect(r.grossProfit.toString()).toBe("3600");
    expect(r.netProfit.toString()).toBe("1900");
  });

  it("takes settlement discounts off the profit, not off sales", () => {
    const r = computeProfit({ sales: "10000", returnsValue: "0", costOfGoodsSold: "6000", returnedCost: "0", adjustments: "0", expenses: "1000", settlementDiscounts: "250" });
    expect(r.netSales.toString()).toBe("10000");
    expect(r.grossProfit.toString()).toBe("4000");
    expect(r.netProfit.toString()).toBe("2750");
  });

  it("adds a discount received from the company to the profit", () => {
    const r = computeProfit({ sales: "10000", returnsValue: "0", costOfGoodsSold: "6000", returnedCost: "0", adjustments: "0", expenses: "0", discountsReceived: "401.60" });
    expect(r.netProfit.toString()).toBe("4401.6");
  });
});

describe("computeCustomerDue", () => {
  it("clears the due with a settlement discount as well as cash", () => {
    // Owes 50,000; pays 48,000 and is forgiven 2,000: nothing left.
    expect(computeCustomerDue({ opening: "0", invoiced: "50000", paid: "48000", credits: "0", discounts: "2000" }).toString()).toBe("0");
  });

  it("is opening + invoiced - paid - credits", () => {
    expect(computeCustomerDue({ opening: "500", invoiced: "2000", paid: "1200", credits: "300" }).toString()).toBe("1000");
  });
});

describe("splitProfit", () => {
  it("splits by share and the parts add up exactly", () => {
    const parts = splitProfit("1000", ["33.33", "33.33", "33.34"]);
    expect(parts.reduce((a, p) => a.plus(p), parts[0]!.minus(parts[0]!)).toString()).toBe("1000");
  });

  it("allocates only the partners' portion when shares are below 100%", () => {
    expect(splitProfit("1000", ["50", "30"]).map((p) => p.toString())).toEqual(["500", "300"]);
  });

  it("shares a loss too", () => {
    expect(splitProfit("-100", ["60", "40"]).map((p) => p.toString())).toEqual(["-60", "-40"]);
  });
});
