import { z } from "zod";
import { UserFacingError } from "@/lib/errors";
import { ZERO, roundMoney, sum } from "@/lib/money";
import { parseInput } from "@/lib/entries/access";
import type { EntryActor } from "@/lib/entries/types";
import {
  assertNoDuplicateLines,
  batchSchema,
  entryDateSchema,
  entryUnitSchema,
  billedQuantity,
  lineValue,
  moneyAmountSchema,
  optionalMoneySchema,
  optionalText,
  paymentMethodSchema,
  quantitySchema,
} from "@/lib/entries/lines";
import { entryDateFromKey, loadActiveVariants, resolveLineQuantity, saveEntry } from "./common";

/**
 * A delivery cost entered with the stock-in (truck fare, unloading labour...). Each becomes an
 * expense in the Expenses section, linked to this stock-in. Not owed to the company.
 */
export const deliveryCostSchema = z
  .object({
    categoryId: z.string().trim().min(1, "Choose a category for each delivery cost"),
    amount: moneyAmountSchema,
    method: paymentMethodSchema.default("CASH"),
    payee: optionalText(120),
    note: optionalText(200),
  })
  .refine((c) => c.amount.gt(0), { message: "Each delivery cost needs an amount above zero", path: ["amount"] });

/** Stock In form (System Design 4.3). Quantities in box/piece/sq ft, purchase price per piece. */
export const stockInSchema = z.object({
  date: entryDateSchema,
  supplierId: z.string().trim().min(1, "Choose a supplier"),
  supplierRef: optionalText(60),
  costs: z.array(deliveryCostSchema).max(10, "At most 10 delivery costs per stock in").default([]),
  paidAmount: optionalMoneySchema,
  paymentMethod: paymentMethodSchema.default("CASH"),
  note: optionalText(500),
  lines: z
    .array(
      z.object({
        variantId: z.string().trim().min(1, "Choose a product"),
        batch: batchSchema,
        unit: entryUnitSchema,
        quantity: quantitySchema,
        unitPrice: moneyAmountSchema,
      })
    )
    .min(1, "Add at least one item")
    .max(100, "At most 100 lines per stock in"),
});

export type StockInInput = z.input<typeof stockInSchema>;

export async function saveStockIn(actor: EntryActor, input: unknown, existingId?: string) {
  const data = parseInput(stockInSchema, input);
  const entryDate = await entryDateFromKey(data.date);

  return saveEntry(actor, "STOCK_IN", entryDate, existingId, async (ctx, id) => {
    const supplier = await ctx.tx.supplier.findFirst({ where: { id: data.supplierId, deletedAt: null } });
    if (!supplier) throw new UserFacingError("The selected supplier is archived or does not exist.");

    const variants = await loadActiveVariants(ctx.tx, data.lines.map((l) => l.variantId));
    const items = data.lines.map((l) => {
      const v = variants.get(l.variantId)!;
      const q = resolveLineQuantity(v, l.unit, l.quantity);
      return {
        variantId: v.id,
        batch: l.batch,
        ...q,
        priceBasis: v.priceBasis,
        unitPrice: l.unitPrice,
        // Priced per piece, or per sq ft of what the pieces cover.
        lineTotal: lineValue(l.unitPrice, billedQuantity(q.quantity, v.priceBasis, q.unitsPerBox, q.sqftPerBox)),
        label: `${v.sku}${l.batch ? ` (batch ${l.batch})` : ""}`,
      };
    });
    assertNoDuplicateLines(items.map((i) => ({ key: `${i.variantId}|${i.batch}`, label: i.label })));

    const subtotal = roundMoney(sum(items.map((i) => i.lineTotal)));
    if (data.paidAmount.gt(subtotal)) {
      throw new UserFacingError("Paid amount cannot be more than the goods total.");
    }

    // Delivery costs: every category must be an active one.
    const categoryIds = [...new Set(data.costs.map((c) => c.categoryId))];
    if (categoryIds.length) {
      const found = await ctx.tx.expenseCategory.count({ where: { id: { in: categoryIds }, deletedAt: null, isActive: true } });
      if (found !== categoryIds.length) throw new UserFacingError("One of the delivery cost categories is archived or no longer exists. Choose another.");
    }
    const costTotal = roundMoney(sum(data.costs.map((c) => c.amount)));
    const saveCosts = async (stockInId: string) => {
      // A resubmitted stock-in replaces its (rejected) costs with the ones on the form.
      await ctx.tx.expense.deleteMany({ where: { stockInId } });
      if (data.costs.length === 0) return;
      await ctx.tx.expense.createMany({
        data: data.costs.map((c) => ({
          categoryId: c.categoryId,
          amount: c.amount,
          method: c.method,
          payee: c.payee ?? null,
          note: c.note ?? null,
          status: "PENDING" as const,
          entryDate,
          createdById: actor.id,
          stockInId,
        })),
      });
    };

    const header = {
      supplierId: supplier.id,
      supplierRef: data.supplierRef ?? null,
      subtotal,
      // Delivery costs are expenses now, not spread into the product cost.
      transportCost: ZERO,
      paidAmount: data.paidAmount,
      paymentMethod: data.paymentMethod,
      note: data.note ?? null,
      entryDate,
    };
    const itemRows = items.map(({ label: _label, ...rest }) => rest);

    if (id) {
      await ctx.tx.stockInItem.deleteMany({ where: { stockInId: id } });
      await ctx.tx.stockIn.update({ where: { id }, data: { ...header, items: { create: itemRows } } });
      await saveCosts(id);
      return { id, summary: { lines: items.length, subtotal: subtotal.toString(), deliveryCosts: costTotal.toString() } };
    }
    const row = await ctx.tx.stockIn.create({
      data: { ...header, status: "PENDING", createdById: actor.id, items: { create: itemRows } },
      select: { id: true },
    });
    await saveCosts(row.id);
    return { id: row.id, summary: data.costs.length ? { deliveryCosts: costTotal.toString() } : {} };
  });
}
