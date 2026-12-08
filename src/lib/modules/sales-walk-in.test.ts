import { describe, expect, it } from "vitest";
import { saleSchema } from "./sales";
import { UNNAMED_BUYER, buyerLabel } from "@/lib/walk-in";

const line = { variantId: "v1", batch: "", unit: "PIECE", quantity: "10", unitPrice: "50" };

describe("sale: shop customer or retail walk-in", () => {
  it("needs a customer for an account sale", () => {
    const r = saleSchema.safeParse({ date: "2026-12-05", lines: [line] });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe("Choose a customer");
  });

  it("needs no customer for a walk-in sale; buyer details are optional", () => {
    const r = saleSchema.safeParse({ date: "2026-12-05", walkIn: true, buyerName: "  ", lines: [line] });
    expect(r.success).toBe(true);
    expect(r.data?.buyerName).toBeUndefined();
  });

  it("shows the buyer's name for walk-in sales and the account name otherwise", () => {
    expect(buyerLabel({ buyerName: "Karim", customer: { name: "Retail / walk-in", isWalkIn: true } })).toBe("Karim");
    expect(buyerLabel({ buyerName: null, customer: { name: "Retail / walk-in", isWalkIn: true } })).toBe(UNNAMED_BUYER);
    expect(buyerLabel({ buyerName: "ignored", customer: { name: "Rahim Traders", isWalkIn: false } })).toBe("Rahim Traders");
  });
});
