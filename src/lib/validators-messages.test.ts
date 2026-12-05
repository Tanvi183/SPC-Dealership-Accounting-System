import { describe, expect, it } from "vitest";
import { numberInputProblem, quantitySchema } from "./validators";

describe("numberInputProblem", () => {
  it("accepts plain numbers", () => {
    expect(numberInputProblem("12", "quantity", 4, 10)).toBeNull();
    expect(numberInputProblem("12.5", "amount", 2, 12)).toBeNull();
  });
  it("names the real problem", () => {
    expect(numberInputProblem("-2", "quantity", 4, 10)).toMatch(/positive quantity, without a minus sign/);
    expect(numberInputProblem("abc", "amount", 2, 12)).toMatch(/as a number/);
    expect(numberInputProblem("1.234", "amount", 2, 12)).toMatch(/at most 2 decimal places/);
    expect(numberInputProblem("12345678901", "quantity", 4, 10)).toMatch(/too large/);
  });
  it("is the message a negative return quantity gets", () => {
    const r = quantitySchema.safeParse("-2");
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toMatch(/without a minus sign/);
  });
});
