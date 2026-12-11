import { describe, expect, it } from "vitest";
import { dec } from "@/lib/money";
import { netOfReturns } from "./sale-returns";

const line = (id: string, qty: string, total: string, discount = "0") => ({ id, quantity: dec(qty), lineTotal: dec(total), discount: dec(discount) });

describe("netOfReturns", () => {
  it("keeps untouched lines as they are", () => {
    const items = [line("a", "300", "146250")];
    expect(netOfReturns(items, new Map())).toEqual(items);
  });

  it("takes returned pieces off the quantity and the amount", () => {
    const [kept] = netOfReturns([line("a", "300", "146250", "300")], new Map([["a", dec(20)]]));
    expect(kept!.quantity.toString()).toBe("280");
    expect(kept!.lineTotal.toString()).toBe("136500");
    expect(kept!.discount.toString()).toBe("280");
  });

  it("drops a line that was returned in full", () => {
    const out = netOfReturns([line("a", "10", "1000"), line("b", "5", "500")], new Map([["a", dec(10)]]));
    expect(out.map((l) => l.id)).toEqual(["b"]);
  });
});
