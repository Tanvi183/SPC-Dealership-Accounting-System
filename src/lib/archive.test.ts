import { describe, expect, it } from "vitest";
import { toArchiveRow } from "./archive";

const base = { id: "a1", action: "ENTRY_DELETED", entityId: "x", createdAt: new Date("2026-12-09T05:00:00Z"), user: { name: "Admin" } };

describe("toArchiveRow", () => {
  it("reads a deleted invoice with its items", () => {
    const r = toArchiveRow({
      ...base,
      entity: "Sale",
      before: { invoiceNo: "STX-2026-000009", entryDate: "2026-12-08T18:00:00.000Z", total: "21000", status: "APPROVED", customerId: "c1", items: [{ variantId: "v1", batch: "B1", quantity: "100", unitPrice: "210", lineTotal: "21000" }] },
    });
    expect(r).toMatchObject({ kind: "Sale", reference: "STX-2026-000009", amount: "21000", status: "APPROVED", partyId: "c1", deletedBy: "Admin" });
    expect(r?.lines).toHaveLength(1);
  });

  it("adds transport to a deleted stock-in's amount", () => {
    const r = toArchiveRow({ ...base, entity: "StockIn", before: { documentNo: null, subtotal: "1000", transportCost: "50", status: "PENDING", supplierId: "s1", items: [] } });
    expect(r).toMatchObject({ kind: "StockIn", reference: "Stock in (no number yet)", amount: "1050" });
  });

  it("describes deleted money entries", () => {
    const row = (before: object) => toArchiveRow({ ...base, action: "MONEY_ENTRY_DELETED", entity: "MoneyEntry", before });
    expect(row({ type: "INVESTMENT", amount: "6000000", to: "BANK", from: null })).toMatchObject({ reference: "Money added", detail: "Into Bank" });
    expect(row({ type: "WITHDRAWAL", amount: "5", from: "CASH", to: null })).toMatchObject({ reference: "Money deducted", detail: "From Cash" });
    expect(row({ type: "TRANSFER", amount: "5", from: "CASH", to: "BANK" })).toMatchObject({ reference: "Money moved", detail: "Cash → Bank" });
  });

  it("ignores other audit rows", () => {
    expect(toArchiveRow({ ...base, entity: "User", before: {} })).toBeNull();
  });
});
