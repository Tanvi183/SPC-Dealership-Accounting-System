import { describe, expect, it } from "vitest";
import { actionLabel, actionOptionLabel, describeChanges, entityLabel, fieldLabel, roleLabel } from "./audit-labels";

describe("audit labels", () => {
  it("turns codes into plain words", () => {
    expect(actionLabel("LOGIN_SUCCESS")).toBe("Signed in");
    expect(actionLabel("REPORT_EXPORTED")).toBe("Downloaded");
    expect(actionLabel("PRODUCT_CREATED")).toBe("Created");
    expect(actionLabel("STOCK_IN_APPROVED")).toBe("Approved");
    expect(actionOptionLabel("STOCK_IN_APPROVED")).toBe("Stock in approved");
    expect(entityLabel("Sale")).toBe("Invoice");
    expect(entityLabel("Supplier")).toBe("Company");
    expect(entityLabel("SomethingNew")).toBe("Something new");
    expect(fieldLabel("paidAmount")).toBe("Paid amount");
    expect(fieldLabel("customerId")).toBe("Customer ID");
    expect(roleLabel("ADMIN")).not.toBe("ADMIN");
  });

  it("lists only changed fields, old → new", () => {
    expect(describeChanges({ price: 190, name: "A" }, { price: 195, name: "A" })).toEqual([{ field: "Price", from: "190", to: "195" }]);
    expect(describeChanges(null, { active: true, note: "" })).toEqual([
      { field: "Active", to: "Yes" },
    ]); // the empty note says nothing
    expect(describeChanges(null, null)).toEqual([]);
  });

  it("lists an approval's results as fields, without the document number", () => {
    expect(describeChanges({ status: "PENDING" }, { status: "APPROVED", effects: { total: "19500", movements: 1, documentNo: "RET-2026-000001", refundType: "REDUCE_DUE" } })).toEqual([
      { field: "Status", from: "Pending", to: "Approved" },
      { field: "Total", to: "19,500" },
      { field: "Stock lines", to: "1" },
      { field: "Refund type", to: "Reduce due" },
    ]);
  });

  it("shows dates, codes, lines and edits in plain words", () => {
    expect(describeChanges(null, { entryDate: "2026-12-04T18:00:00.000Z", type: "STOCK_IN", status: "PENDING" })).toEqual([
      { field: "Entry date", to: "05 Dec 2026" },
      { field: "Type", to: "Stock in" },
      { field: "Status", to: "Pending" },
    ]);
    const edit = describeChanges(null, {
      reason: "Fewer pieces",
      changes: { before: { total: "146250", lines: [{ sku: "DJ-1-5", pieces: "300" }] }, after: { total: "121875", lines: [{ sku: "DJ-1-5", pieces: "250" }] } },
    });
    expect(edit).toEqual([
      { field: "Reason", to: "Fewer pieces" },
      { field: "Total", from: "146,250", to: "121,875" },
      { field: "Lines", from: "DJ-1-5 × 300 pcs", to: "DJ-1-5 × 250 pcs" },
    ]);
  });
});
