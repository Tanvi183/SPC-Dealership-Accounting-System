import { postStockMovements, reverseStockMovementsForSource } from "@/lib/stock-ledger";
import { UserFacingError } from "@/lib/errors";
import { sum } from "@/lib/money";
import { enqueueSyncJob } from "@/lib/sync-queue";
import type { EntryContext } from "../types";
import { landedUnitCosts } from "../lines";
import { allocateDocumentNumber, assertVariantsActive, movementSummary, standardHandler } from "./common";

/**
 * Delivery costs entered on a stock-in are expenses that follow it: they start counting when the
 * delivery is approved and stop when it is rejected or cancelled. Returns how many changed.
 */
async function followCosts(ctx: EntryContext, stockInId: string, kind: "approve" | "reject" | "cancel"): Promise<number> {
  const from = kind === "cancel" ? "APPROVED" : "PENDING";
  const rows = await ctx.tx.expense.findMany({ where: { stockInId, status: from }, select: { id: true } });
  if (rows.length === 0) return 0;
  const parent = await ctx.tx.stockIn.findUniqueOrThrow({ where: { id: stockInId }, select: { rejectReason: true, cancelReason: true } });
  const data =
    kind === "approve"
      ? { status: "APPROVED" as const, approvedById: ctx.actor.id, approvedAt: ctx.now, rejectReason: null }
      : kind === "reject"
        ? { status: "REJECTED" as const, rejectReason: parent.rejectReason ?? "Stock in rejected" }
        : { status: "CANCELLED" as const, cancelledById: ctx.actor.id, cancelledAt: ctx.now, cancelReason: parent.cancelReason ?? "Stock in cancelled" };
  await ctx.tx.expense.updateMany({ where: { id: { in: rows.map((r) => r.id) }, status: from }, data });
  if (kind !== "reject") {
    for (const r of rows) {
      await enqueueSyncJob(ctx.tx, { entity: "Expense", entityId: r.id, action: kind === "approve" ? "APPROVED" : "CANCELLED", tab: "Expenses" });
    }
  }
  return rows.length;
}

/**
 * Stock In (System Design 4.3). On approval: GRN number, landed cost per piece (purchase price +
 * share of transport), +SELLABLE stock. The supplier payable is computed from approved rows.
 * On cancel: REVERSAL rows, refused if the pieces were already sold.
 */
export const stockInHandler = standardHandler({
  type: "STOCK_IN",
  entity: "StockIn",
  syncTab: "Stock In",
  delegate: (tx) => tx.stockIn,
  async onApprove(ctx, entry) {
    const doc = await ctx.tx.stockIn.findUniqueOrThrow({
      where: { id: entry.id },
      include: { items: { orderBy: { id: "asc" } }, supplier: { select: { isActive: true, deletedAt: true, name: true } } },
    });
    if (!doc.supplier.isActive || doc.supplier.deletedAt) {
      throw new UserFacingError(`Supplier "${doc.supplier.name}" is archived. Restore the supplier first.`);
    }
    await assertVariantsActive(ctx.tx, doc.items.map((i) => i.variantId));

    const costs = landedUnitCosts(doc.items, doc.transportCost);
    for (const [i, item] of doc.items.entries()) {
      await ctx.tx.stockInItem.update({ where: { id: item.id }, data: { landedUnitCost: costs[i]! } });
    }

    const documentNo = await allocateDocumentNumber(ctx, "STOCK_IN", doc.entryDate);
    await ctx.tx.stockIn.update({ where: { id: doc.id }, data: { documentNo } });

    const count = await postStockMovements(
      ctx.tx,
      { sourceType: "StockIn", sourceId: doc.id },
      doc.items.map((item, i) => ({
        variantId: item.variantId,
        batch: item.batch,
        type: "STOCK_IN" as const,
        bucket: "SELLABLE" as const,
        quantity: item.quantity,
        unitCost: costs[i]!,
        movementDate: doc.entryDate,
      })),
      ctx.actor.id
    );
    const deliveryCosts = await followCosts(ctx, doc.id, "approve");
    return movementSummary(count, {
      documentNo,
      pieces: sum(doc.items.map((i) => i.quantity)).toString(),
      total: doc.subtotal.toString(),
      ...(deliveryCosts ? { deliveryCosts: String(deliveryCosts) } : {}),
    });
  },
  async onReject(ctx, entry) {
    await followCosts(ctx, entry.id, "reject");
  },
  async onCancel(ctx, entry) {
    const count = await reverseStockMovementsForSource(
      ctx.tx,
      { sourceType: "StockIn", sourceId: entry.id },
      ctx.actor.id,
      entry.entryDate
    );
    await followCosts(ctx, entry.id, "cancel");
    return movementSummary(count);
  },
});
