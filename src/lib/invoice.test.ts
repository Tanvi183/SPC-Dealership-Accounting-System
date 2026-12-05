import { describe, expect, it } from "vitest";
import { amountInWords } from "./invoice";

describe("amountInWords", () => {
  it("uses lakh and crore for taka", () => {
    expect(amountInWords(120000)).toBe("One Lakh Twenty Thousand Taka Only");
    expect(amountInWords(5000000)).toBe("Fifty Lakh Taka Only");
    expect(amountInWords(12345678)).toBe("One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Taka Only");
    expect(amountInWords(0)).toBe("Zero Taka Only");
  });

  it("adds paisa", () => {
    expect(amountInWords(1050.5)).toBe("One Thousand Fifty Taka and Fifty Paisa Only");
  });

  it("uses million for dollars", () => {
    expect(amountInWords(1250000, true)).toBe("One Million Two Hundred Fifty Thousand Dollars Only");
  });
});
