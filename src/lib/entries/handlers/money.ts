import { UserFacingError } from "@/lib/errors";
import { assertPaymentFits } from "@/lib/balances";
import type { EntryHandler } from "../types";
import { standardHandler } from "./common";

/**
 * Money-only entries: expenses, payments and partner transactions. Approval just makes them count
 * (balances, cash and profit are computed from APPROVED rows); cancellation makes them stop
 * counting. No stock or document number is involved.
 */

const noEffects = async () => ({ effects: "status only" });

const plainExpenseHandler = standardHandler({
  type: "EXPENSE",
  entity: "Expense",
  syncTab: "Expenses",
  delegate: (tx) => tx.expense,
  onApprove: noEffects,
  onCancel: noEffects,
  // Delivery costs follow their stock-in, so they are not separate things to approve.
  extraPendingWhere: { stockInId: null },
});

export const expenseHandler: EntryHandler = {
  ...plainExpenseHandler,
  async transition(tx, id, from, to) {
    const linked = await tx.expense.findUnique({ where: { id }, select: { stockInId: true } });
    if (linked?.stockInId) {
      throw new UserFacingError("This cost belongs to a stock-in. Approve, reject or cancel the stock-in instead.");
    }
    return plainExpenseHandler.transition(tx, id, from, to);
  },
};

export const paymentHandler = standardHandler({
  type: "PAYMENT",
  entity: "Payment",
  syncTab: "Payments",
  delegate: (tx) => tx.payment,
  async onApprove(ctx, entry) {
    const payment = await ctx.tx.payment.findUniqueOrThrow({
      where: { id: entry.id },
      include: { sale: { select: { status: true, customerId: true, invoiceNo: true } } },
    });
    if (payment.sale && payment.sale.status !== "APPROVED") {
      throw new UserFacingError(
        `Invoice ${payment.sale.invoiceNo ?? ""} is ${payment.sale.status.toLowerCase()}; a payment can only be linked to an approved sale.`
      );
    }
    // Re-checked here: other payments may have been approved since this one was entered.
    const problem = await assertPaymentFits(ctx.tx, payment);
    if (problem) throw new UserFacingError(problem);
    return { effects: "balance" };
  },
  onCancel: noEffects,
});

export const partnerTransactionHandler = standardHandler({
  type: "PARTNER_TRANSACTION",
  entity: "PartnerTransaction",
  syncTab: "Partner Transactions",
  delegate: (tx) => tx.partnerTransaction,
  onApprove: noEffects,
  onCancel: noEffects,
});
