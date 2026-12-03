import { postStockMovements, reverseStockMovementsForSource } from "@/lib/stock-ledger";
import { UserFacingError } from "@/lib/errors";
import { cashRefundProblem } from "@/lib/balances";
import { ZERO, dec } from "@/lib/money";
import { allocateDocumentNumber, assertVariantsActive, movementSummary, standardHandler } from "./common";

/**
 * Sale return (System Design 4.6). On approval: the sale must still be approved, each line may not
 * exceed sold - already approved returns; GOOD goes back to sellable stock at the sale line's
 * cost (the cost of sale is reversed); DAMAGED goes to the damaged bucket at zero value, so the
 * damage shows as a loss in profit straight away (its cost of sale is not added back). Refund effect (reduce due / cash / credit note)
 * is computed from approved rows. On cancel: REVERSAL rows.
 */
export const saleReturnHandler = standardHandler({
  type: "SALE_RETURN",
  entity: "SaleReturn",
  syncTab: "Returns",
  delegate: (tx) => tx.saleReturn,
  async onApprove(ctx, entry) {
    const ret = await ctx.tx.saleReturn.findUniqueOrThrow({
      where: { id: entry.id },
      include: {
        items: { orderBy: { id: "asc" }, include: { saleItem: true } },
        sale: { select: { status: true, invoiceNo: true } },
      },
    });
    if (ret.sale.status !== "APPROVED") {
      throw new UserFacingError(`The original sale is ${ret.sale.status.toLowerCase()}; only approved sales can take returns.`);
    }
    await assertVariantsActive(ctx.tx, ret.items.map((i) => i.variantId));
    if (ret.refundType === "CASH_REFUND") {
      const problem = await cashRefundProblem(ctx.tx, ret.saleId, ret.id);
      if (problem) throw new UserFacingError(problem);
    }

    // Re-check limits against returns approved since this one was entered.
    const saleItemIds = ret.items.map((i) => i.saleItemId);
    const approved = await ctx.tx.saleReturnItem.groupBy({
      by: ["saleItemId"],
      where: { saleItemId: { in: saleItemIds }, saleReturn: { status: "APPROVED", id: { not: ret.id } } },
      _sum: { quantity: true },
    });
    const approvedBy = new Map(approved.map((a) => [a.saleItemId, dec(a._sum.quantity ?? 0)]));
    const thisReturn = new Map<string, ReturnType<typeof dec>>();
    for (const item of ret.items) {
      thisReturn.set(item.saleItemId, (thisReturn.get(item.saleItemId) ?? ZERO).plus(item.quantity));
    }
    for (const item of ret.items) {
      const already = approvedBy.get(item.saleItemId) ?? ZERO;
      const total = already.plus(thisReturn.get(item.saleItemId) ?? ZERO);
      if (total.gt(item.saleItem.quantity)) {
        throw new UserFacingError(
          `Return exceeds the quantity sold for a line of ${ret.sale.invoiceNo ?? "the sale"}: ` +
            `${item.saleItem.quantity.toString()} pcs sold, ${already.toString()} already returned.`
        );
      }
    }

    for (const item of ret.items) {
      await ctx.tx.saleReturnItem.update({
        where: { id: item.id },
        data: { unitCost: item.condition === "GOOD" ? item.saleItem.costAtSale ?? ZERO : ZERO },
      });
    }

    const documentNo = await allocateDocumentNumber(ctx, "SALE_RETURN", ret.entryDate);
    await ctx.tx.saleReturn.update({ where: { id: ret.id }, data: { documentNo } });

    const count = await postStockMovements(
      ctx.tx,
      { sourceType: "SaleReturn", sourceId: ret.id },
      ret.items.map((item) => ({
        variantId: item.variantId,
        batch: item.batch,
        type: item.condition === "GOOD" ? ("RETURN_GOOD" as const) : ("RETURN_DAMAGED" as const),
        bucket: item.condition === "GOOD" ? ("SELLABLE" as const) : ("DAMAGED" as const),
        quantity: item.quantity,
        unitCost: item.condition === "GOOD" ? item.saleItem.costAtSale ?? ZERO : ZERO,
        movementDate: ret.entryDate,
      })),
      ctx.actor.id
    );
    return movementSummary(count, { documentNo, total: ret.total.toString(), refundType: ret.refundType });
  },
  async onCancel(ctx, entry) {
    const count = await reverseStockMovementsForSource(
      ctx.tx,
      { sourceType: "SaleReturn", sourceId: entry.id },
      ctx.actor.id,
      entry.entryDate
    );
    return movementSummary(count);
  },
});
