import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { partySchema, supplierExtras } from "./parties";

describe("company opening balance", () => {
  it("stores an advance as a negative balance", () => {
    const data = partySchema.parse({ name: "DONGFENG", openingBalance: "5000000", openingAdvance: true });
    expect(supplierExtras(data).openingBalance.toString()).toBe("-5000000");
  });
  it("keeps money owed positive", () => {
    const data = partySchema.parse({ name: "DONGFENG", openingBalance: "75000", openingAdvance: false });
    expect(supplierExtras(data).openingBalance.toString()).toBe("75000");
  });
});
