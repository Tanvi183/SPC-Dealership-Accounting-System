import { z } from "zod";
import { UserFacingError } from "@/lib/errors";
import { ZERO, dec, roundMoney, sum } from "@/lib/money";
import { formatPieces } from "@/lib/ledger";
import { parseInput } from "@/lib/entries/access";
import type { EntryActor } from "@/lib/entries/types";
import {
  entryDateSchema,
  entryUnitSchema,
  optionalText,
  paymentMethodSchema,
  quantitySchema,
  resolveQuantity,
  returnLineValue,
  returnableQuantity,
} from "@/lib/entries/lines";
import { entryDateFromKey, saveEntry } from "./common";
import { cashRefundProblem } from "@/lib/balances";

/**
 * Sale return (System Design 4.6): always linked to an approved invoice, per sale line, never more
 * than sold minus already returned (approved and pending returns both count, so two pending returns
 * cannot together exceed the sale).
 */
export const saleReturnSchema = z.object({
  date: entryDateSchema,
  saleId: z.string().trim().min(1, "Choose the invoice"),
  refundType: z.enum(["REDUCE_DUE", "CASH_REFUND", "CREDIT_NOTE"]),
  paymentMethod: paymentMethodSchema.default("CASH"),
  reason: z.string().trim().min(3, "Give the reason for the return (at least 3 characters)").max(300),
  note: optionalText(500),
  lines: z
    .array(
      z.object({
        saleItemId: z.string().trim().min(1),
        unit: entryUnitSchema,
        quantity: quantitySchema,
        condition: z.enum(["GOOD", "DAMAGED"]),
      })
    )
    .min(1, "Return at least one item")
    .max(100),
});

export type SaleReturnInput = z.input<typeof saleReturnSchema>;

export const REFUND_LABEL = {
  REDUCE_DUE: "Reduce customer due",
  CASH_REFUND: "Cash refund",
  CREDIT_NOTE: "Credit note",
} as const;

export async function saveSaleReturn(actor: EntryActor, input: unknown, existingId?: string) {
  const data = parseInput(saleReturnSchema, input);
  const entryDate = await entryDateFromKey(data.date);

  return saveEntry(actor, "SALE_RETURN", entryDate, existingId, async (ctx, id) => {
    const sale = await ctx.tx.sale.findUnique({
      where: { id: data.saleId },
      include: { items: { include: { variant: { select: { sku: true } } } }, customer: { select: { isWalkIn: true } } },
    });
    if (!sale || sale.status !== "APPROVED") throw new UserFacingError("Returns can only be made against an approved invoice.");
    if (entryDate < sale.entryDate) throw new UserFacingError("The return date cannot be before the sale date.");

    const saleItems = new Map(sale.items.map((i) => [i.id, i]));
    const already = await ctx.tx.saleReturnItem.groupBy({
      by: ["saleItemId"],
      where: {
        saleItemId: { in: sale.items.map((i) => i.id) },
        saleReturn: { status: { in: ["PENDING", "APPROVED"] }, ...(id ? { id: { not: id } } : {}) },
      },
      _sum: { quantity: true },
    });
    const returnedBy = new Map(already.map((a) => [a.saleItemId, dec(a._sum.quantity ?? 0)]));

    const requested = new Map<string, ReturnType<typeof dec>>();
    const items = data.lines.map((l) => {
      const si = saleItems.get(l.saleItemId);
      if (!si) throw new UserFacingError("A returned line does not belong to this invoice.");
      const q = resolveQuantity(
        { id: si.variantId, sku: si.variant.sku, unitsPerBox: si.unitsPerBox, sqftPerBox: si.sqftPerBox },
        l.unit,
        l.quantity
      );
      requested.set(si.id, (requested.get(si.id) ?? ZERO).plus(q.quantity));
      return {
        saleItemId: si.id,
        variantId: si.variantId,
        batch: si.batch,
        condition: l.condition,
        quantity: q.quantity,
        lineTotal: returnLineValue(si.lineTotal, si.quantity, q.quantity),
      };
    });

    for (const [saleItemId, qty] of requested) {
      const si = saleItems.get(saleItemId)!;
      const left = returnableQuantity(si.quantity, returnedBy.get(saleItemId) ?? ZERO);
      if (qty.gt(left)) {
        throw new UserFacingError(
          `${si.variant.sku}: only ${formatPieces(left)} can still be returned ` +
            `(sold ${formatPieces(si.quantity)}, other returns included).`
        );
      }
    }

    const total = roundMoney(sum(items.map((i) => i.lineTotal)));
    // A retail sale was paid in full and has no account to hold a due or credit.
    if (sale.customer.isWalkIn && data.refundType !== "CASH_REFUND") {
      throw new UserFacingError("Returns on a retail (walk-in) sale are refunded in cash.");
    }
    if (data.refundType === "CASH_REFUND") {
      const problem = await cashRefundProblem(ctx.tx, sale.id, id);
      if (problem) throw new UserFacingError(problem);
    }
    const header = {
      saleId: sale.id,
      customerId: sale.customerId,
      reason: data.reason,
      refundType: data.refundType,
      total,
      refundAmount: data.refundType === "CASH_REFUND" ? total : ZERO,
      paymentMethod: data.paymentMethod,
      note: data.note ?? null,
      entryDate,
    };

    if (id) {
      await ctx.tx.saleReturnItem.deleteMany({ where: { returnId: id } });
      await ctx.tx.saleReturn.update({ where: { id }, data: { ...header, items: { create: items } } });
      return { id, summary: { lines: items.length, total: total.toString() } };
    }
    const row = await ctx.tx.saleReturn.create({
      data: { ...header, status: "PENDING", createdById: actor.id, items: { create: items } },
      select: { id: true },
    });
    return { id: row.id, summary: {} };
  });
}
