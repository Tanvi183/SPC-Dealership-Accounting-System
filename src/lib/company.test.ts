import { describe, expect, it } from "vitest";
import { dec, ZERO } from "@/lib/money";
import { nextDue, unpaidByPurchase } from "./company";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const buy = (date: string, amount: string) => ({ date: d(date), debit: dec(amount), credit: ZERO });
const pay = (date: string, amount: string) => ({ date: d(date), debit: ZERO, credit: dec(amount) });

describe("unpaid per purchase (oldest first)", () => {
  const purchases = [
    { id: "b", date: d("2026-12-10"), amount: dec("500") },
    { id: "a", date: d("2026-12-01"), amount: dec("1000") },
  ];
  it("pays the opening balance, then the oldest purchase", () => {
    const m = unpaidByPurchase(dec("200"), purchases, dec("900"));
    expect(m.get("a")?.toString()).toBe("300");
    expect(m.get("b")?.toString()).toBe("500");
  });
  it("an advance covers everything", () => {
    const m = unpaidByPurchase(ZERO, purchases, dec("5000000"));
    expect(m.get("a")?.isZero()).toBe(true);
    expect(m.get("b")?.isZero()).toBe(true);
  });
});

describe("company payment due (oldest debt paid first)", () => {
  it("is null without payment terms or debt", () => {
    expect(nextDue(ZERO, [buy("2026-12-01", "1000")], 0, d("2026-11-01"))).toBeNull();
    expect(nextDue(ZERO, [buy("2026-12-01", "1000"), pay("2026-12-02", "1000")], 30, d("2026-11-01"))).toBeNull();
  });

  it("points at the oldest purchase not fully paid", () => {
    const due = nextDue(ZERO, [buy("2026-12-01", "1000"), buy("2026-12-10", "500"), pay("2026-12-12", "1200")], 30, d("2026-11-01"), d("2026-12-15"));
    expect(due?.date.toISOString().slice(0, 10)).toBe("2026-12-10");
    expect(due?.amount.toString()).toBe("300");
    expect(due?.dueDate.toISOString().slice(0, 10)).toBe("2027-01-09");
    expect(due?.overdue).toBe(false);
  });

  it("counts the opening balance first and flags overdue", () => {
    const due = nextDue(dec("400"), [buy("2026-12-01", "1000"), pay("2026-12-02", "100")], 10, d("2026-11-01"), d("2026-12-20"));
    expect(due?.date.toISOString().slice(0, 10)).toBe("2026-11-01");
    expect(due?.amount.toString()).toBe("300");
    expect(due?.overdue).toBe(true);
  });
});
