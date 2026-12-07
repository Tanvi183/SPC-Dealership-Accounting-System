import { getStockValuation, lockVariantsForUpdate, postStockMovements, reverseStockMovementsForSource } from "@/lib/stock-ledger";
import { type Decimal, ZERO } from "@/lib/money";
import { pricePerPiece } from "@/lib/entries/lines";
import { allocateDocumentNumber, assertVariantsActive, movementSummary, standardHandler } from "./common";

/**
 * Stock adjustment (System Design 4.7): breakage, count differences, corrections. Never overwrites
 * stock. On approval each line posts an ADJUSTMENT movement (+ or -) to its bucket:
 *  - removals at the bucket's current average cost (so stock value falls by what it was worth);
 *  - additions at the typed cost; else, for SELLABLE, the variant's average cost (or the catalog
 *    purchase price); for DAMAGED, zero: damaged goods carry no value unless a salvage value is
 *    typed, so "move to damaged" (remove sellable + add damaged) books the loss when it happens.
 * The value moved shows as an adjustment gain/loss in profit and loss.
 *
 * Opening stock (isOpening) only adds; blank costs use the catalog purchase price, and its value is
 * left out of profit and loss (finance.ts): it is stock you already owned, not a gain.
 */
export const stockAdjustmentHandler = standardHandler({
  type: "STOCK_ADJUSTMENT",
  entity: "StockAdjustment",
  syncTab: "Stock Adjustments",
  delegate: (tx) => tx.stockAdjustment,
  async onApprove(ctx, entry) {
    const adj = await ctx.tx.stockAdjustment.findUniqueOrThrow({
      where: { id: entry.id },
      include: {
        items: { orderBy: { id: "asc" }, include: { variant: { select: { purchasePrice: true, priceBasis: true, unitsPerBox: true, sqftPerBox: true } } } },
      },
    });
    const variantIds = adj.items.map((i) => i.variantId);
    await assertVariantsActive(ctx.tx, variantIds);
    await lockVariantsForUpdate(ctx.tx, variantIds);

    const costs: Decimal[] = [];
    for (const item of adj.items) {
      let cost: Decimal;
      if (item.quantity.isNegative()) {
        cost = (await getStockValuation(ctx.tx, item.variantId, item.bucket)).averageUnitCost ?? ZERO;
      } else if (item.unitCost) {
        cost = item.unitCost;
      } else if (item.bucket === "DAMAGED") {
        cost = ZERO;
      } else if (adj.isOpening) {
        cost = pricePerPiece(item.variant.purchasePrice, item.variant.priceBasis, item.variant.unitsPerBox, item.variant.sqftPerBox);
      } else {
        cost =
          (await getStockValuation(ctx.tx, item.variantId, "SELLABLE")).averageUnitCost ??
          pricePerPiece(item.variant.purchasePrice, item.variant.priceBasis, item.variant.unitsPerBox, item.variant.sqftPerBox);
      }
      costs.push(cost);
      await ctx.tx.stockAdjustmentItem.update({ where: { id: item.id }, data: { unitCost: cost } });
    }

    const documentNo = await allocateDocumentNumber(ctx, "STOCK_ADJUSTMENT", adj.entryDate);
    await ctx.tx.stockAdjustment.update({ where: { id: adj.id }, data: { documentNo } });

    const count = await postStockMovements(
      ctx.tx,
      { sourceType: "StockAdjustment", sourceId: adj.id },
      adj.items.map((item, i) => ({
        variantId: item.variantId,
        batch: item.batch,
        type: "ADJUSTMENT" as const,
        bucket: item.bucket,
        quantity: item.quantity,
        unitCost: costs[i]!,
        movementDate: adj.entryDate,
      })),
      ctx.actor.id
    );
    return movementSummary(count, { documentNo });
  },
  async onCancel(ctx, entry) {
    const count = await reverseStockMovementsForSource(
      ctx.tx,
      { sourceType: "StockAdjustment", sourceId: entry.id },
      ctx.actor.id,
      entry.entryDate
    );
    return movementSummary(count);
  },
});
