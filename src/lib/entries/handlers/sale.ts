import { getStockValuation, lockVariantsForUpdate, postStockMovements, reverseStockMovementsForSource } from "@/lib/stock-ledger";
import { UserFacingError } from "@/lib/errors";
import { ZERO, roundUnitCost } from "@/lib/money";
import { pricePerPiece } from "@/lib/entries/lines";
import { allocateDocumentNumber, assertVariantsActive, movementSummary, standardHandler } from "./common";

/**
 * Sale (System Design 4.4). On approval, inside one transaction: variants locked, stock re-checked
 * per batch (the ledger refuses to go below zero), cost_at_sale = current weighted average cost,
 * invoice number, SALE movements. The customer due is computed from approved rows.
 * On cancel: refused while returns exist against the sale; otherwise REVERSAL rows (the invoice
 * keeps its number and shows CANCELLED).
 */
export const saleHandler = standardHandler({
  type: "SALE",
  entity: "Sale",
  syncTab: "Sales",
  delegate: (tx) => tx.sale,
  async onApprove(ctx, entry) {
    const sale = await ctx.tx.sale.findUniqueOrThrow({
      where: { id: entry.id },
      include: {
        items: { orderBy: { id: "asc" }, include: { variant: { select: { purchasePrice: true, priceBasis: true, unitsPerBox: true, sqftPerBox: true } } } },
        customer: { select: { isActive: true, deletedAt: true, name: true, approvalStatus: true } },
      },
    });
    if (!sale.customer.isActive || sale.customer.deletedAt) {
      throw new UserFacingError(`Customer "${sale.customer.name}" is archived. Restore the customer first.`);
    }
    if (sale.customer.approvalStatus !== "APPROVED") {
      throw new UserFacingError(`Customer "${sale.customer.name}" was added by a Manager and is not approved yet. Approve the customer first (Approvals page or Customers).`);
    }
    const variantIds = sale.items.map((i) => i.variantId);
    await assertVariantsActive(ctx.tx, variantIds);
    // Lock first so the average cost cannot change between reading it and posting the sale.
    await lockVariantsForUpdate(ctx.tx, variantIds);

    const costByVariant = new Map<string, ReturnType<typeof roundUnitCost>>();
    for (const item of sale.items) {
      if (costByVariant.has(item.variantId)) continue;
      const valuation = await getStockValuation(ctx.tx, item.variantId, "SELLABLE");
      costByVariant.set(
        item.variantId,
        valuation.averageUnitCost ??
          // Nothing on hand: the ledger below will refuse the sale anyway; keep a sane value.
          pricePerPiece(item.variant.purchasePrice, item.variant.priceBasis, item.variant.unitsPerBox, item.variant.sqftPerBox)
      );
    }
    for (const item of sale.items) {
      await ctx.tx.saleItem.update({
        where: { id: item.id },
        data: { costAtSale: costByVariant.get(item.variantId) ?? ZERO },
      });
    }

    const invoiceNo = await allocateDocumentNumber(ctx, "INVOICE", sale.entryDate);
    await ctx.tx.sale.update({ where: { id: sale.id }, data: { invoiceNo } });

    const count = await postStockMovements(
      ctx.tx,
      { sourceType: "Sale", sourceId: sale.id },
      sale.items.map((item) => ({
        variantId: item.variantId,
        batch: item.batch,
        type: "SALE" as const,
        bucket: "SELLABLE" as const,
        quantity: item.quantity.negated(),
        unitCost: costByVariant.get(item.variantId) ?? ZERO,
        movementDate: sale.entryDate,
      })),
      ctx.actor.id
    );
    return movementSummary(count, { invoiceNo, total: sale.total.toString() });
  },
  async onCancel(ctx, entry) {
    const openReturns = await ctx.tx.saleReturn.count({
      where: { saleId: entry.id, status: { in: ["PENDING", "APPROVED"] } },
    });
    if (openReturns > 0) {
      throw new UserFacingError(
        "This sale has returns recorded against it. Cancel or reject those returns before cancelling the sale."
      );
    }
    const openPayments = await ctx.tx.payment.count({
      where: { saleId: entry.id, status: { in: ["PENDING", "APPROVED"] } },
    });
    if (openPayments > 0) {
      throw new UserFacingError(
        "Payments are recorded against this invoice. Cancel or reject those payments before cancelling the sale."
      );
    }
    const count = await reverseStockMovementsForSource(
      ctx.tx,
      { sourceType: "Sale", sourceId: entry.id },
      ctx.actor.id,
      entry.entryDate
    );
    return movementSummary(count);
  },
});
