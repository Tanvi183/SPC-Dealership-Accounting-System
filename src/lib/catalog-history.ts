import { prisma } from "@/lib/prisma";

/**
 * Which of these variants were ever used in stock or entries. Such items can never be deleted:
 * the stock history is append-only and every entry line keeps its product (ON DELETE RESTRICT).
 */
export async function variantsWithHistory(variantIds: string[]): Promise<Set<string>> {
  if (variantIds.length === 0) return new Set();
  const where = { variantId: { in: variantIds } };
  const groups = await Promise.all([
    prisma.stockMovement.groupBy({ by: ["variantId"], where }),
    prisma.stockInItem.groupBy({ by: ["variantId"], where }),
    prisma.saleItem.groupBy({ by: ["variantId"], where }),
    prisma.saleReturnItem.groupBy({ by: ["variantId"], where }),
    prisma.stockAdjustmentItem.groupBy({ by: ["variantId"], where }),
  ]);
  return new Set(groups.flat().map((g) => g.variantId));
}

export const HISTORY_REASON = "Used in stock or entries, so it is kept for your records. It stays hidden everywhere.";
