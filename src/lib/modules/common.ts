import type { EntryUnit, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { UserFacingError } from "@/lib/errors";
import { businessDayStart } from "@/lib/business-time";
import { getBusinessTimeZone } from "@/lib/settings";
import { createEntry, resubmitEntry } from "@/lib/entries/engine";
import "@/lib/entries/handlers";
import type { EntryActor, EntryContext, EntryType, Tx } from "@/lib/entries/types";
import { resolveQuantity, type ResolvedQuantity } from "@/lib/entries/lines";
import { type DecimalLike, dec } from "@/lib/money";

/** Business-day start for a "YYYY-MM-DD" key in the business time zone. */
export async function entryDateFromKey(dateKey: string): Promise<Date> {
  return businessDayStart(dateKey, await getBusinessTimeZone());
}

/**
 * Creates a new entry, or (with `existingId`) applies the creator's fixes to their REJECTED entry
 * and resubmits it. `write` builds and saves the rows; it gets the id when resubmitting.
 */
export async function saveEntry(
  actor: EntryActor,
  type: EntryType,
  entryDate: Date,
  existingId: string | undefined,
  write: (ctx: EntryContext, existingId: string | undefined) => Promise<{ id: string; summary: Prisma.InputJsonValue }>
): Promise<{ id: string; status: "PENDING" | "APPROVED" }> {
  if (!existingId) {
    return createEntry(actor, type, {
      entryDate,
      create: async (ctx) => (await write(ctx, undefined)).id,
    });
  }
  await resubmitEntry(actor, type, existingId, async (ctx) => (await write(ctx, existingId)).summary);
  return { id: existingId, status: "PENDING" };
}

export interface VariantForLine {
  id: string;
  sku: string;
  unitsPerBox: Prisma.Decimal;
  sqftPerBox: Prisma.Decimal;
  sellingPrice: Prisma.Decimal;
  purchasePrice: Prisma.Decimal;
  priceBasis: "PIECE" | "SQFT";
  product: { code: string; name: string };
}

/** Loads the active variants used by a document's lines (refuses archived/unknown ones). */
export async function loadActiveVariants(tx: Tx, ids: string[]): Promise<Map<string, VariantForLine>> {
  const unique = [...new Set(ids)];
  const variants = await tx.variant.findMany({
    where: { id: { in: unique }, isActive: true, deletedAt: null, product: { isActive: true, deletedAt: null } },
    select: {
      id: true,
      sku: true,
      unitsPerBox: true,
      sqftPerBox: true,
      sellingPrice: true,
      purchasePrice: true,
      priceBasis: true,
      product: { select: { code: true, name: true } },
    },
  });
  if (variants.length !== unique.length) {
    throw new UserFacingError("One of the products is archived or no longer exists. Remove that line and try again.");
  }
  return new Map(variants.map((v) => [v.id, v]));
}

export function resolveLineQuantity(variant: VariantForLine, unit: EntryUnit, quantity: DecimalLike): ResolvedQuantity {
  return resolveQuantity(variant, unit, quantity);
}

/** Approved sellable pieces per variant+batch (for "not enough stock" checks while entering). */
export async function availableByBatch(
  tx: Pick<Tx, "stockMovement">,
  variantIds: string[],
  bucket: "SELLABLE" | "DAMAGED" = "SELLABLE"
): Promise<Map<string, Prisma.Decimal>> {
  const rows = await tx.stockMovement.groupBy({
    by: ["variantId", "batch"],
    where: { variantId: { in: [...new Set(variantIds)] }, bucket },
    _sum: { quantity: true },
  });
  return new Map(rows.map((r) => [`${r.variantId}|${r.batch}`, dec(r._sum.quantity ?? 0)]));
}

export { prisma };
