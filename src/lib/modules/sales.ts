import { z } from "zod";
import { UserFacingError } from "@/lib/errors";
import { ZERO, roundMoney, sum } from "@/lib/money";
import { formatPieces } from "@/lib/ledger";
import { parseInput } from "@/lib/entries/access";
import type { EntryActor, EntryContext } from "@/lib/entries/types";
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
import { editApprovedEntry } from "@/lib/entries/engine";
import { getStockValuation, lockVariantsForUpdate, replaceStockMovementsForSource } from "@/lib/stock-ledger";
import { pricePerPiece } from "@/lib/entries/lines";
import { enqueueSyncJob } from "@/lib/sync-queue";
import type { Decimal } from "@/lib/money";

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

type SaleData = z.output<typeof saleSchema>;

/** Checks the sale form against the database and works out every line: shared by save and edit. */
async function buildSale(ctx: EntryContext, actor: EntryActor, data: SaleData, opts: { existing: boolean; checkStock: boolean }) {
  if (data.walkIn && !RETAIL_SALES && !opts.existing) {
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
  if (opts.checkStock) {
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

  return { customer, items, subtotal, discount, total };
}

export async function saveSale(
  actor: EntryActor,
  input: unknown,
  existingId?: string,
) {
  const data = parseInput(saleSchema, input);
  const entryDate = await entryDateFromKey(data.date);

  return saveEntry(actor, "SALE", entryDate, existingId, async (ctx, id) => {
    const { customer, items, subtotal, discount, total } = await buildSale(ctx, actor, data, { existing: Boolean(id), checkStock: true });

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

/**
 * Admin correction of an APPROVED sale invoice, in place: same invoice number, still approved.
 * Lines, date, customer, paid amount and note are replaced with the form's; its stock movements
 * are reversed and re-posted (the ledger checks only the net change, so raising a quantity needs
 * just the extra pieces in stock). The customer's due follows by itself (summed from approved
 * sales). Refused while returns point at its lines; with payments recorded against it the total
 * cannot drop below them and the customer cannot change.
 */
export async function editApprovedSale(actor: EntryActor, id: string, input: unknown, reason: string) {
  const data = parseInput(saleSchema, input);
  const entryDate = await entryDateFromKey(data.date);

  await editApprovedEntry(actor, "SALE", id, reason, async (ctx) => {
    const before = await ctx.tx.sale.findUniqueOrThrow({
      where: { id },
      include: { items: { orderBy: { id: "asc" }, include: { variant: { select: { sku: true } } } }, customer: { select: { isWalkIn: true } } },
    });
    const label = before.invoiceNo ?? "This invoice";
    const returns = await ctx.tx.saleReturn.count({ where: { saleId: id } });
    if (returns > 0) {
      throw new UserFacingError(`${label} has ${returns === 1 ? "a return" : `${returns} returns`} recorded against it, so its lines cannot change. Cancel the returns first, or record the difference as a new sale or return.`);
    }
    if (data.walkIn !== before.customer.isWalkIn) {
      throw new UserFacingError("A retail (walk-in) sale cannot become a customer sale, or the other way round.");
    }

    const { customer, items, subtotal, discount, total } = await buildSale(ctx, actor, data, { existing: true, checkStock: false });
    const c = await ctx.tx.customer.findUniqueOrThrow({ where: { id: customer.id }, select: { isActive: true, deletedAt: true, name: true, approvalStatus: true } });
    if (!c.isActive || c.deletedAt) throw new UserFacingError(`Customer "${c.name}" is archived. Restore the customer first.`);
    if (c.approvalStatus !== "APPROVED") throw new UserFacingError(`Customer "${c.name}" is not approved yet. Approve the customer first.`);

    // Payments recorded against this invoice still count towards it.
    const payments = await ctx.tx.payment.findMany({ where: { saleId: id, status: { in: ["PENDING", "APPROVED"] } }, select: { amount: true, discount: true } });
    if (payments.length > 0) {
      if (customer.id !== before.customerId) {
        throw new UserFacingError(`Payments are recorded against ${label}, so its customer cannot change. Cancel those payments first.`);
      }
      const received = roundMoney(sum(payments.map((p) => p.amount.plus(p.discount))).plus(data.paidAmount));
      if (total.lt(received)) {
        throw new UserFacingError(`The new total (${total.toFixed(2)}) is less than what was already paid on ${label} (${received.toFixed(2)}). Lower the paid amount or cancel a payment first.`);
      }
    }

    // Cost of each piece sold: what it was when the sale was made; a product added now takes the current average.
    const variantIds = [...new Set(items.map((i) => i.variantId))];
    await lockVariantsForUpdate(ctx.tx, variantIds);
    const costByVariant = new Map<string, Decimal>();
    for (const old of before.items) if (old.costAtSale && !costByVariant.has(old.variantId)) costByVariant.set(old.variantId, old.costAtSale);
    for (const vId of variantIds) {
      if (costByVariant.has(vId)) continue;
      const valuation = await getStockValuation(ctx.tx, vId, "SELLABLE");
      const v = await ctx.tx.variant.findUniqueOrThrow({ where: { id: vId }, select: { purchasePrice: true, priceBasis: true, unitsPerBox: true, sqftPerBox: true } });
      costByVariant.set(vId, valuation.averageUnitCost ?? pricePerPiece(v.purchasePrice, v.priceBasis, v.unitsPerBox, v.sqftPerBox));
    }

    await ctx.tx.saleItem.deleteMany({ where: { saleId: id } });
    await ctx.tx.sale.update({
      where: { id },
      data: {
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
        items: { create: items.map(({ label: _l, gross: _g, ...rest }) => ({ ...rest, costAtSale: costByVariant.get(rest.variantId) ?? ZERO })) },
      },
    });

    const stock = await replaceStockMovementsForSource(
      ctx.tx,
      { sourceType: "Sale", sourceId: id },
      items.map((item) => ({
        variantId: item.variantId,
        batch: item.batch,
        type: "SALE" as const,
        bucket: "SELLABLE" as const,
        quantity: item.quantity.negated(),
        unitCost: costByVariant.get(item.variantId) ?? ZERO,
        movementDate: entryDate,
      })),
      actor.id
    );
    await enqueueSyncJob(ctx.tx, { entity: "Sale", entityId: id, action: "APPROVED", tab: "Sales" });

    return {
      invoiceNo: before.invoiceNo,
      before: {
        entryDate: before.entryDate.toISOString(),
        customerId: before.customerId,
        total: before.total.toString(),
        paidAmount: before.paidAmount.toString(),
        lines: before.items.map((i) => ({ sku: i.variant.sku, batch: i.batch, pieces: i.quantity.toString(), unitPrice: i.unitPrice.toString(), discount: i.discount.toString(), lineTotal: i.lineTotal.toString() })),
      },
      after: {
        entryDate: entryDate.toISOString(),
        customerId: customer.id,
        total: total.toString(),
        paidAmount: data.paidAmount.toString(),
        lines: items.map((i) => ({ sku: i.label, pieces: i.quantity.toString(), unitPrice: i.unitPrice.toString(), discount: i.discount.toString(), lineTotal: i.lineTotal.toString() })),
      },
      stock,
    };
  });
  return { id, status: "APPROVED" as const };
}
