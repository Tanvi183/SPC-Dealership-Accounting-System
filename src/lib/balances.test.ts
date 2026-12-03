import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { assertPaymentFits, cashRefundProblem, invoiceBalance } from "./balances";

const D = (v: number | string) => new Prisma.Decimal(v);
type Where = Record<string, unknown>;

/** Tiny in-memory stand-in for the aggregates balances.ts runs. */
function fakeDb(state: {
  sale?: { total: number; paidAmount: number };
  payments?: Array<{ id: string; amount: number; type?: string }>;
  returns?: Array<{ id: string; total: number; refundType: string; refundAmount: number }>;
  customerOpening?: number;
  supplierOpening?: number;
  stockIn?: { subtotal: number; paidAmount: number };
}) {
  const notId = (w: Where) => ((w.id as { not?: string } | undefined)?.not ?? null);
  const db = {
    sale: {
      findUnique: async () => (state.sale ? { total: D(state.sale.total), paidAmount: D(state.sale.paidAmount) } : null),
      aggregate: async () => ({ _sum: { total: D(state.sale?.total ?? 0), paidAmount: D(state.sale?.paidAmount ?? 0) } }),
    },
    payment: {
      aggregate: async ({ where }: { where: Where }) => {
        const rows = (state.payments ?? []).filter(
          (p) => p.id !== notId(where) && (!where.type || (p.type ?? "CUSTOMER_IN") === where.type)
        );
        return { _sum: { amount: D(rows.reduce((a, p) => a + p.amount, 0)) } };
      },
    },
    saleReturn: {
      aggregate: async ({ where }: { where: Where }) => {
        let rows = (state.returns ?? []).filter((r) => r.id !== notId(where));
        if (typeof where.refundType === "string") rows = rows.filter((r) => r.refundType === where.refundType);
        if (where.refundType && typeof where.refundType === "object") {
          const allowed = (where.refundType as { in: string[] }).in;
          rows = rows.filter((r) => allowed.includes(r.refundType));
        }
        return {
          _sum: { total: D(rows.reduce((a, r) => a + r.total, 0)), refundAmount: D(rows.reduce((a, r) => a + r.refundAmount, 0)) },
        };
      },
    },
    customer: { findUnique: async () => ({ openingBalance: D(state.customerOpening ?? 0) }) },
    supplier: { findUnique: async () => ({ openingBalance: D(state.supplierOpening ?? 0) }) },
    stockIn: {
      aggregate: async () => ({ _sum: { subtotal: D(state.stockIn?.subtotal ?? 0), paidAmount: D(state.stockIn?.paidAmount ?? 0) } }),
    },
  };
  return db as unknown as Parameters<typeof invoiceBalance>[0];
}

describe("invoiceBalance", () => {
  it("subtracts returns and payments, adds back cash refunds", async () => {
    const db = fakeDb({
      sale: { total: 1000, paidAmount: 200 },
      payments: [{ id: "p1", amount: 300 }],
      returns: [{ id: "r1", total: 100, refundType: "CASH_REFUND", refundAmount: 100 }],
    });
    const b = await invoiceBalance(db, "s1");
    // 1000 - 100 returned - (500 paid - 100 refunded) = 500
    expect(b?.due.toString()).toBe("500");
  });

  it("leaves out the entry being approved", async () => {
    const db = fakeDb({ sale: { total: 1000, paidAmount: 0 }, payments: [{ id: "p1", amount: 1000 }] });
    expect((await invoiceBalance(db, "s1", { paymentId: "p1" }))?.due.toString()).toBe("1000");
  });
});

describe("assertPaymentFits", () => {
  it("allows paying exactly what is due", async () => {
    const db = fakeDb({ sale: { total: 1000, paidAmount: 400 } });
    const p = { type: "CUSTOMER_IN" as const, customerId: "c", supplierId: null, saleId: "s1", amount: D(600) };
    expect(await assertPaymentFits(db, p)).toBeNull();
  });

  it("refuses more than the invoice due", async () => {
    const db = fakeDb({ sale: { total: 1000, paidAmount: 400 }, customerOpening: 5000 });
    const p = { type: "CUSTOMER_IN" as const, customerId: "c", supplierId: null, saleId: "s1", amount: D(700) };
    expect(await assertPaymentFits(db, p)).toMatch(/Only 600.00 is still due/);
  });

  it("refuses more than the customer owes in total", async () => {
    const db = fakeDb({ sale: { total: 1000, paidAmount: 1000 } });
    const p = { type: "CUSTOMER_IN" as const, customerId: "c", supplierId: null, saleId: null, amount: D(1) };
    expect(await assertPaymentFits(db, p)).toMatch(/owes nothing/);
  });

  it("refuses paying a supplier more than is owed", async () => {
    const db = fakeDb({ stockIn: { subtotal: 800, paidAmount: 300 }, payments: [{ id: "x", amount: 200, type: "SUPPLIER_OUT" }] });
    const ok = { type: "SUPPLIER_OUT" as const, customerId: null, supplierId: "s", saleId: null, amount: D(300) };
    expect(await assertPaymentFits(db, ok)).toBeNull();
    expect(await assertPaymentFits(db, { ...ok, amount: D(301) })).toMatch(/You owe this supplier 300.00/);
  });
});

describe("cashRefundProblem", () => {
  it("blocks cash refunds while the invoice is unpaid", async () => {
    const db = fakeDb({ sale: { total: 1000, paidAmount: 0 } });
    expect(await cashRefundProblem(db, "s1")).toMatch(/Reduce customer due/);
  });

  it("allows a cash refund on a fully paid invoice", async () => {
    const db = fakeDb({ sale: { total: 1000, paidAmount: 1000 }, returns: [{ id: "r1", total: 200, refundType: "CASH_REFUND", refundAmount: 200 }] });
    expect(await cashRefundProblem(db, "s1", "r1")).toBeNull();
  });
});
