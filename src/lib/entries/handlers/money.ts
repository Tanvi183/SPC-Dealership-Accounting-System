import { UserFacingError } from "@/lib/errors";
import { assertPaymentFits } from "@/lib/balances";
import { standardHandler } from "./common";

/**
 * Money-only entries: expenses, payments and partner transactions. Approval just makes them count
 * (balances, cash and profit are computed from APPROVED rows); cancellation makes them stop
 * counting. No stock or document number is involved.
 */

const noEffects = async () => ({ effects: "status only" });

export const expenseHandler = standardHandler({
  type: "EXPENSE",
  entity: "Expense",
  syncTab: "Expenses",
  delegate: (tx) => tx.expense,
  onApprove: noEffects,
  onCancel: noEffects,
});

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
