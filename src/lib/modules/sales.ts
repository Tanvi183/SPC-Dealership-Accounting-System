import { z } from "zod";
import { UserFacingError } from "@/lib/errors";
import { ZERO, roundMoney, sum } from "@/lib/money";
import { formatPieces } from "@/lib/ledger";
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
import { walkInCustomer } from "@/lib/walk-in";
import {
  availableByBatch,
  entryDateFromKey,
  loadActiveVariants,
  resolveLineQuantity,
  saveEntry,
} from "./common";
import { RETAIL_SALES } from "@/lib/features";

/**
 * Sale form (System Design 4.4). Price defaults to the catalog selling price per piece and may be
 * changed (the Admin sees list vs charged price at approval). Discount is an amount per line.
 * Stock is checked now against approved stock per batch, and again at approval by the ledger.
 */
export const saleSchema = z
  .object({
    date: entryDateSchema,
    /** A retail (walk-in) sale: no customer account; the buyer's details are optional. */
    walkIn: z.boolean().default(false),
    customerId: z.string().trim().optional(),
    buyerName: optionalText(120),
    buyerPhone: optionalText(40),
    buyerAddress: optionalText(300),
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
          discount: optionalMoneySchema,
        }),
      )
      .min(1, "Add at least one item")
      .max(100, "At most 100 lines per invoice"),
  })
  .refine((d) => d.walkIn || Boolean(d.customerId), {
    message: "Choose a customer",
    path: ["customerId"],
  });

export type SaleInput = z.input<typeof saleSchema>;

export async function saveSale(
  actor: EntryActor,
  input: unknown,
  existingId?: string,
) {
  const data = parseInput(saleSchema, input);
  const entryDate = await entryDateFromKey(data.date);

  return saveEntry(actor, "SALE", entryDate, existingId, async (ctx, id) => {
    if (data.walkIn && !RETAIL_SALES && !id) {
      throw new UserFacingError("Retail (walk-in) sales are switched off. Sell to a shop customer.");
    }
    const customer = data.walkIn
      ? await walkInCustomer(ctx.tx, actor.id)
      : await ctx.tx.customer.findFirst({
          where: { id: data.customerId, deletedAt: null, isWalkIn: false },
        });
    if (!customer)
      throw new UserFacingError(
        "The selected customer is archived or does not exist.",
      );

    const variants = await loadActiveVariants(
      ctx.tx,
      data.lines.map((l) => l.variantId),
    );
    const items = data.lines.map((l) => {
      const v = variants.get(l.variantId)!;
      const q = resolveLineQuantity(v, l.unit, l.quantity);
      // Priced per piece, or per sq ft of what the pieces cover.
      const gross = lineValue(
        l.unitPrice,
        billedQuantity(q.quantity, v.priceBasis, q.unitsPerBox, q.sqftPerBox),
      );
      if (l.discount.gt(gross))
        throw new UserFacingError(
          `${v.sku}: discount is more than the line amount.`,
        );
      return {
        variantId: v.id,
        batch: l.batch,
        ...q,
        priceBasis: v.priceBasis,
        listUnitPrice: v.sellingPrice,
        unitPrice: l.unitPrice,
        discount: l.discount,
        gross,
        lineTotal: roundMoney(gross.minus(l.discount)),
        label: `${v.sku}${l.batch ? ` (batch ${l.batch})` : ""}`,
      };
    });
    assertNoDuplicateLines(
      items.map((i) => ({ key: `${i.variantId}|${i.batch}`, label: i.label })),
    );

    // Block sales above approved stock per batch (System Design 4.4).
    const available = await availableByBatch(
      ctx.tx,
      items.map((i) => i.variantId),
    );
    const short = items.filter((i) =>
      (available.get(`${i.variantId}|${i.batch}`) ?? ZERO).lt(i.quantity),
    );
    if (short.length > 0) {
      throw new UserFacingError(
        "Not enough stock: " +
          short
            .map((i) => {
              const have = available.get(`${i.variantId}|${i.batch}`) ?? ZERO;
              return `${i.label} has ${formatPieces(have)} (needs ${formatPieces(i.quantity)})`;
            })
            .join("; ") +
          ".",
      );
    }

    const subtotal = roundMoney(sum(items.map((i) => i.gross)));
    const discount = roundMoney(sum(items.map((i) => i.discount)));
    const total = roundMoney(sum(items.map((i) => i.lineTotal)));
    if (data.paidAmount.gt(total))
      throw new UserFacingError(
        "Paid amount cannot be more than the invoice total.",
      );
    // No account to collect a due from later.
    if (data.walkIn && !data.paidAmount.eq(total)) {
      throw new UserFacingError(
        "A retail (walk-in) sale must be paid in full. For credit, sell to a customer account.",
      );
    }

    const header = {
      customerId: customer.id,
      buyerName: data.walkIn ? (data.buyerName ?? null) : null,
      buyerPhone: data.walkIn ? (data.buyerPhone ?? null) : null,
      buyerAddress: data.walkIn ? (data.buyerAddress ?? null) : null,
      subtotal,
      discount,
      total,
      paidAmount: data.paidAmount,
      paymentMethod: data.paymentMethod,
      note: data.note ?? null,
      entryDate,
    };
    const itemRows = items.map(({ label: _l, gross: _g, ...rest }) => rest);

    if (id) {
      await ctx.tx.saleItem.deleteMany({ where: { saleId: id } });
      await ctx.tx.sale.update({
        where: { id },
        data: { ...header, items: { create: itemRows } },
      });
      return { id, summary: { lines: items.length, total: total.toString() } };
    }
    const row = await ctx.tx.sale.create({
      data: {
        ...header,
        status: "PENDING",
        createdById: actor.id,
        items: { create: itemRows },
      },
      select: { id: true },
    });
    return { id: row.id, summary: {} };
  });
}
