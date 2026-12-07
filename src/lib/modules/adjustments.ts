import { z } from "zod";
import { UserFacingError } from "@/lib/errors";
import { ZERO, roundUnitCost } from "@/lib/money";
import { formatPieces } from "@/lib/ledger";
import { parseInput } from "@/lib/entries/access";
import type { EntryActor } from "@/lib/entries/types";
import {
  assertNoDuplicateLines,
  batchSchema,
  entryDateSchema,
  entryUnitSchema,
  moneyAmountSchema,
  optionalText,
  quantitySchema,
} from "@/lib/entries/lines";
import { availableByBatch, entryDateFromKey, loadActiveVariants, resolveLineQuantity, saveEntry } from "./common";

/**
 * Stock adjustment (System Design 4.7): add or remove pieces in the sellable or damaged bucket,
 * always with a reason and approval. "Move to damaged" is a remove from SELLABLE plus an add to
 * DAMAGED on two lines of the same adjustment.
 */
export const adjustmentSchema = z.object({
  date: entryDateSchema,
  /** Opening stock: only additions; kept out of profit and loss. */
  opening: z.boolean().default(false),
  reason: z.string().trim().min(3, "Give the reason (at least 3 characters)").max(300),
  note: optionalText(500),
  lines: z
    .array(
      z.object({
        variantId: z.string().trim().min(1, "Choose a product"),
        batch: batchSchema,
        bucket: z.enum(["SELLABLE", "DAMAGED"]),
        direction: z.enum(["ADD", "REMOVE"]),
        unit: entryUnitSchema,
        quantity: quantitySchema,
        /** Optional cost per piece for added stock (blank = average cost). */
        boxCost: z
          .union([z.string(), z.number(), z.undefined(), z.null()])
          .transform((v) => (v === undefined || v === null || String(v).trim() === "" ? undefined : String(v)))
          .pipe(moneyAmountSchema.optional()),
      })
    )
    .min(1, "Add at least one line")
    .max(100),
}).refine((d) => !d.opening || d.lines.every((l) => l.direction === "ADD"), {
  message: "Opening stock can only add stock. Use a normal adjustment to remove any.",
  path: ["lines"],
});

export type AdjustmentInput = z.input<typeof adjustmentSchema>;

export async function saveAdjustment(actor: EntryActor, input: unknown, existingId?: string) {
  const data = parseInput(adjustmentSchema, input);
  const entryDate = await entryDateFromKey(data.date);

  return saveEntry(actor, "STOCK_ADJUSTMENT", entryDate, existingId, async (ctx, id) => {
    const variants = await loadActiveVariants(ctx.tx, data.lines.map((l) => l.variantId));
    const items = data.lines.map((l) => {
      const v = variants.get(l.variantId)!;
      const q = resolveLineQuantity(v, l.unit, l.quantity);
      return {
        variantId: v.id,
        batch: l.batch,
        bucket: l.bucket,
        entryUnit: q.entryUnit,
        entryQuantity: q.entryQuantity,
        quantity: l.direction === "ADD" ? q.quantity : q.quantity.negated(),
        unitsPerBox: q.unitsPerBox,
        // The form field is per PIECE (it was per box before prices moved to pieces).
        unitCost: l.direction === "ADD" && l.boxCost ? roundUnitCost(l.boxCost) : null,
        cfg: q,
        label: `${v.sku}${l.batch ? ` (batch ${l.batch})` : ""} ${l.bucket.toLowerCase()}`,
      };
    });
    assertNoDuplicateLines(items.map((i) => ({ key: `${i.variantId}|${i.batch}|${i.bucket}`, label: i.label })));

    for (const bucket of ["SELLABLE", "DAMAGED"] as const) {
      const removals = items.filter((i) => i.bucket === bucket && i.quantity.isNegative());
      if (removals.length === 0) continue;
      const available = await availableByBatch(ctx.tx, removals.map((i) => i.variantId), bucket);
      for (const i of removals) {
        const have = available.get(`${i.variantId}|${i.batch}`) ?? ZERO;
        if (have.lt(i.quantity.negated())) {
          throw new UserFacingError(`${i.label}: only ${formatPieces(have)} on hand to remove.`);
        }
      }
    }

    const header = { reason: data.reason, note: data.note ?? null, entryDate, isOpening: data.opening };
    const rows = items.map(({ label: _l, cfg: _c, ...rest }) => rest);

    if (id) {
      await ctx.tx.stockAdjustmentItem.deleteMany({ where: { adjustmentId: id } });
      await ctx.tx.stockAdjustment.update({ where: { id }, data: { ...header, items: { create: rows } } });
      return { id, summary: { lines: rows.length } };
    }
    const row = await ctx.tx.stockAdjustment.create({
      data: { ...header, status: "PENDING", createdById: actor.id, items: { create: rows } },
      select: { id: true },
    });
    return { id: row.id, summary: {} };
  });
}
