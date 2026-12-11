import { z } from "zod";
import { UserFacingError } from "@/lib/errors";
import { ZERO, roundMoney, sum } from "@/lib/money";
import { parseInput } from "@/lib/entries/access";
import type { EntryActor, EntryContext } from "@/lib/entries/types";
import {
  assertNoDuplicateLines,
  batchSchema,
  entryDateSchema,
  entryUnitSchema,
  billedQuantity,
  landedUnitCosts,
  lineValue,
  moneyAmountSchema,
  optionalMoneySchema,
  optionalText,
  paymentMethodSchema,
  quantitySchema,
} from "@/lib/entries/lines";
import { editApprovedEntry } from "@/lib/entries/engine";
import { replaceStockMovementsForSource } from "@/lib/stock-ledger";
import { enqueueSyncJob } from "@/lib/sync-queue";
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
  // Discount the company gave on this delivery (not paid, not owed).
  discount: optionalMoneySchema,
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

type StockInData = z.output<typeof stockInSchema>;

/** Checks the form against the database and works out every line: shared by save and edit. */
async function buildStockIn(ctx: EntryContext, data: StockInData) {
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
  if (data.paidAmount.plus(data.discount).gt(subtotal)) {
    throw new UserFacingError("Paid now plus the company's discount cannot be more than the goods total.");
  }

  // Delivery costs: every category must be an active one.
  const categoryIds = [...new Set(data.costs.map((c) => c.categoryId))];
  if (categoryIds.length) {
    const found = await ctx.tx.expenseCategory.count({ where: { id: { in: categoryIds }, deletedAt: null, isActive: true } });
    if (found !== categoryIds.length) throw new UserFacingError("One of the delivery cost categories is archived or no longer exists. Choose another.");
  }
  const costTotal = roundMoney(sum(data.costs.map((c) => c.amount)));
  return { supplier, items, subtotal, costTotal };
}

export async function saveStockIn(actor: EntryActor, input: unknown, existingId?: string) {
  const data = parseInput(stockInSchema, input);
  const entryDate = await entryDateFromKey(data.date);

  return saveEntry(actor, "STOCK_IN", entryDate, existingId, async (ctx, id) => {
    const { supplier, items, subtotal, costTotal } = await buildStockIn(ctx, data);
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
      discount: data.discount,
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

/**
 * Admin correction of an APPROVED stock-in, in place: same GRN number, still approved. The lines,
 * date, paid amount and delivery costs are replaced with the form's; its stock movements are
 * reversed and re-posted at the new quantities and costs (refused if pieces already sold would
 * make stock go below zero). The company balance follows by itself (it is summed from the
 * approved stock-ins). Sales already made keep the cost they were recorded with.
 */
export async function editApprovedStockIn(actor: EntryActor, id: string, input: unknown, reason: string) {
  const data = parseInput(stockInSchema, input);
  const entryDate = await entryDateFromKey(data.date);

  await editApprovedEntry(actor, "STOCK_IN", id, reason, async (ctx) => {
    const before = await ctx.tx.stockIn.findUniqueOrThrow({
      where: { id },
      include: { items: { orderBy: { id: "asc" }, include: { variant: { select: { sku: true } } } }, expenses: true },
    });
    const { supplier, items, subtotal, costTotal } = await buildStockIn(ctx, data);
    // Delivery costs are expenses, not part of the product cost (as when saving a new stock-in).
    const unitCosts = landedUnitCosts(items, ZERO);

    await ctx.tx.stockInItem.deleteMany({ where: { stockInId: id } });
    await ctx.tx.stockIn.update({
      where: { id },
      data: {
        supplierId: supplier.id,
        supplierRef: data.supplierRef ?? null,
        subtotal,
        transportCost: ZERO,
        paidAmount: data.paidAmount,
        discount: data.discount,
        paymentMethod: data.paymentMethod,
        note: data.note ?? null,
        entryDate,
        items: { create: items.map(({ label: _label, ...rest }, i) => ({ ...rest, landedUnitCost: unitCosts[i]! })) },
      },
    });

    const stock = await replaceStockMovementsForSource(
      ctx.tx,
      { sourceType: "StockIn", sourceId: id },
      items.map((item, i) => ({
        variantId: item.variantId,
        batch: item.batch,
        type: "STOCK_IN" as const,
        bucket: "SELLABLE" as const,
        quantity: item.quantity,
        unitCost: unitCosts[i]!,
        movementDate: entryDate,
      })),
      actor.id
    );

    // Delivery costs: the old ones are replaced by the form's, already approved like the delivery.
    await ctx.tx.expense.deleteMany({ where: { stockInId: id } });
    for (const old of before.expenses.filter((x) => x.status === "APPROVED")) {
      await enqueueSyncJob(ctx.tx, { entity: "Expense", entityId: old.id, action: "CANCELLED", tab: "Expenses" });
    }
    for (const c of data.costs) {
      const row = await ctx.tx.expense.create({
        data: {
          categoryId: c.categoryId,
          amount: c.amount,
          method: c.method,
          payee: c.payee ?? null,
          note: c.note ?? null,
          status: "APPROVED",
          approvedById: actor.id,
          approvedAt: ctx.now,
          entryDate,
          createdById: actor.id,
          stockInId: id,
        },
        select: { id: true },
      });
      await enqueueSyncJob(ctx.tx, { entity: "Expense", entityId: row.id, action: "APPROVED", tab: "Expenses" });
    }
    await enqueueSyncJob(ctx.tx, { entity: "StockIn", entityId: id, action: "APPROVED", tab: "Stock In" });

    return {
      documentNo: before.documentNo,
      before: {
        entryDate: before.entryDate.toISOString(),
        subtotal: before.subtotal.toString(),
        paidAmount: before.paidAmount.toString(),
        deliveryCosts: sum(before.expenses.map((x) => x.amount)).toString(),
        lines: before.items.map((i) => ({ sku: i.variant.sku, batch: i.batch, pieces: i.quantity.toString(), unitPrice: i.unitPrice.toString(), lineTotal: i.lineTotal.toString() })),
      },
      after: {
        entryDate: entryDate.toISOString(),
        subtotal: subtotal.toString(),
        paidAmount: data.paidAmount.toString(),
        deliveryCosts: costTotal.toString(),
        lines: items.map((i) => ({ sku: i.label, pieces: i.quantity.toString(), unitPrice: i.unitPrice.toString(), lineTotal: i.lineTotal.toString() })),
      },
      stock,
    };
  });
  return { id, status: "APPROVED" as const };
}
