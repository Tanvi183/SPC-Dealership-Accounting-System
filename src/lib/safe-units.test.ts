import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { hasValidUnitsPerBox, safeFormatPieces, safeIsLowStock } from "./ledger";
import { authRedirectFor } from "./auth-redirect";
import { unitsPerBoxChangeBlocked } from "./stock-ledger";

describe("legacy pieces-per-box never breaks display", () => {
  const bad = { unitsPerBox: "2.5", sqftPerBox: "10" };
  it("formats plainly and flags the variant", () => {
    expect(hasValidUnitsPerBox(bad)).toBe(false);
    expect(safeFormatPieces("7", bad)).toMatch(/7 pcs \(pieces per box needs fixing\)/);
    expect(safeIsLowStock("0", "5", bad)).toBe(true);
    expect(safeIsLowStock("3", "5", bad)).toBe(false);
  });
  it("behaves normally for valid variants", () => {
    expect(safeFormatPieces("9", { unitsPerBox: "4", sqftPerBox: "1" })).toBe("2 box + 1 pcs");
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
