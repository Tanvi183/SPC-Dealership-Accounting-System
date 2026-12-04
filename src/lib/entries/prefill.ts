import type { EntryUnit, Prisma, StockBucket } from "@prisma/client";
import { notFound, redirect } from "next/navigation";
import { variantOptionsByIds } from "@/lib/variant-options";
import { toBusinessDateKey } from "@/lib/business-time";
import { getBusinessTimeZone } from "@/lib/settings";
import type { LineState } from "@/components/entries/form-kit";

/** Builds editor lines from saved items, for fixing and resubmitting a rejected entry. */
export async function linesFromItems(
  items: Array<{
    variantId: string;
    batch: string;
    entryUnit: EntryUnit;
    entryQuantity: Prisma.Decimal;
    quantity?: Prisma.Decimal;
    unitPrice?: Prisma.Decimal;
    discount?: Prisma.Decimal;
    bucket?: StockBucket;
    unitCost?: Prisma.Decimal | null;
    unitsPerBox?: Prisma.Decimal;
  }>,
  canViewCost: boolean
): Promise<LineState[]> {
  const options = new Map((await variantOptionsByIds(items.map((i) => i.variantId), canViewCost)).map((o) => [o.id, o]));
  return items.map((i, idx) => ({
    key: `saved-${idx}`,
    variant: options.get(i.variantId) ?? null,
    batch: i.batch,
    // Older entries may have been typed in boxes; they reopen as the plain piece count.
    unit: "PIECE",
    quantity: (i.quantity ? i.quantity.abs() : i.entryQuantity).toString(),
    unitPrice: i.unitPrice?.toFixed(2) ?? "",
    discount: i.discount && !i.discount.isZero() ? i.discount.toFixed(2) : "",
    bucket: i.bucket ?? "SELLABLE",
    direction: i.quantity && i.quantity.isNegative() ? "REMOVE" : "ADD",
    boxCost: i.unitCost && i.unitsPerBox ? i.unitCost.times(i.unitsPerBox).toFixed(2) : "",
  }));
}

export async function dateKeyOf(date: Date): Promise<string> {
  return toBusinessDateKey(date, await getBusinessTimeZone());
}

/** Only the creator may fix their own REJECTED entry; anything else goes back to the detail page. */
export function assertEditable(
  entry: { status: string; createdById: string } | null,
  userId: string,
  detailHref: string
): asserts entry is { status: string; createdById: string } {
  if (!entry) notFound();
  if (entry.status !== "REJECTED" || entry.createdById !== userId) redirect(detailHref);
}
