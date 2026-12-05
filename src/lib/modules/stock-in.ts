import { z } from "zod";
import { UserFacingError } from "@/lib/errors";
import { roundMoney, sum } from "@/lib/money";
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

/** Stock In form (System Design 4.3). Quantities in box/piece/sq ft, purchase price per piece. */
export const stockInSchema = z.object({
  date: entryDateSchema,
  supplierId: z.string().trim().min(1, "Choose a supplier"),
  supplierRef: optionalText(60),
  transportCost: optionalMoneySchema,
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

    const header = {
      supplierId: supplier.id,
      supplierRef: data.supplierRef ?? null,
      subtotal,
      transportCost: data.transportCost,
      paidAmount: data.paidAmount,
      paymentMethod: data.paymentMethod,
      note: data.note ?? null,
      entryDate,
    };
    const itemRows = items.map(({ label: _label, ...rest }) => rest);

    if (id) {
      await ctx.tx.stockInItem.deleteMany({ where: { stockInId: id } });
      await ctx.tx.stockIn.update({ where: { id }, data: { ...header, items: { create: itemRows } } });
      return { id, summary: { lines: items.length, subtotal: subtotal.toString() } };
    }
    const row = await ctx.tx.stockIn.create({
      data: { ...header, status: "PENDING", createdById: actor.id, items: { create: itemRows } },
      select: { id: true },
    });
    return { id: row.id, summary: {} };
  });
}
