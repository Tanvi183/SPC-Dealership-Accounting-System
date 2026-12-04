import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { boxNote, formatPieces, hasValidUnitsPerBox, isLowStock } from "./ledger";
import { authRedirectFor } from "./auth-redirect";
import { unitsPerBoxChangeBlocked } from "./stock-ledger";

describe("a legacy pieces-per-box never breaks display (stock is in pieces)", () => {
  const bad = { unitsPerBox: "2.5", sqftPerBox: "10" };
  it("still shows pieces and low stock; only the box note is skipped", () => {
    expect(hasValidUnitsPerBox(bad)).toBe(false);
    expect(formatPieces("7")).toBe("7 pcs");
    expect(isLowStock("3", "5")).toBe(true);
    expect(isLowStock("6", "5")).toBe(false);
    expect(boxNote("70", bad)).toBeNull();
  });
  it("gives a box note for valid variants", () => {
    expect(boxNote("9", { unitsPerBox: "4" })).toBe("≈ 2 box + 1 pcs");
  });
});

describe("unitsPerBoxChangeBlocked", () => {
  const db = (count: number) => ({ stockMovement: { count: async () => count } }) as never;
  it("allows no-op, legacy fixes and variants without movements", async () => {
    expect(await unitsPerBoxChangeBlocked(db(5), "v", "4", "4")).toBeNull();
    expect(await unitsPerBoxChangeBlocked(db(5), "v", new Prisma.Decimal("2.5"), "3")).toBeNull();
    expect(await unitsPerBoxChangeBlocked(db(0), "v", "4", "6")).toBeNull();
  });
  it("blocks a change once stock has moved", async () => {
    expect(await unitsPerBoxChangeBlocked(db(3), "v", "4", "6")).toMatch(/cannot change/);
  });
});

describe("authRedirectFor", () => {
  it("routes session problems to the login page", () => {
    expect(authRedirectFor({ ok: false, code: "FORBIDDEN", error: "Account is disabled or inactive" })).toBe("/login?error=disabled");
    expect(authRedirectFor({ ok: false, code: "FORBIDDEN", error: "Your session was signed out. Please sign in again." })).toBe("/login?error=signed-out");
    expect(authRedirectFor({ ok: false, code: "FORBIDDEN", error: "You do not have permission" })).toBeNull();
    expect(authRedirectFor({ ok: false, error: "Business rule" })).toBeNull();
  });
});
