import { prisma } from "@/lib/prisma";
import { describeAttributes, searchStock } from "@/lib/stock-lookup";

/**
 * Product choices for entry forms (stock in, sale, adjustment): conversion, selling price,
 * sellable stock per batch, and the purchase price only for roles that may see cost.
 */
export interface VariantOption {
  id: string;
  sku: string;
  productCode: string;
  productName: string;
  attributes: string;
  unitsPerBox: number;
  sqftPerBox: number;
  /** Prices are per piece or per sq ft. */
  priceBasis: "PIECE" | "SQFT";
  sellingPrice: string;
  purchasePrice: string | null;
  /** Sellable whole pieces. */
  available: number;
  batches: Array<{ batch: string; quantity: number }>;
  /** Pieces in Damaged stock (adjustments that remove damaged pieces need it). */
  damaged: number;
}

/** Damaged pieces on hand per variant (approved movements only, like all stock figures). */
async function damagedByVariant(ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.stockMovement.groupBy({ by: ["variantId"], where: { variantId: { in: ids }, bucket: "DAMAGED" }, _sum: { quantity: true } });
  return new Map(rows.map((r) => [r.variantId, Number(r._sum.quantity ?? 0)]));
}

export async function searchVariantOptions(query: string, canViewCost: boolean): Promise<VariantOption[]> {
  const res = await searchStock(query);
  const damaged = await damagedByVariant(res.results.map((r) => r.variantId));
  const costs = canViewCost
    ? new Map(
        (
          await prisma.variant.findMany({
            where: { id: { in: res.results.map((r) => r.variantId) } },
            select: { id: true, purchasePrice: true },
          })
        ).map((v) => [v.id, v.purchasePrice.toFixed(2)])
      )
    : new Map<string, string>();
  return res.results.map((r) => ({
    id: r.variantId,
    sku: r.sku,
    productCode: r.productCode,
    productName: r.productName,
    attributes: r.attributes,
    unitsPerBox: Number(r.unitsPerBox),
    sqftPerBox: Number(r.sqftPerBox),
    priceBasis: r.priceBasis,
    sellingPrice: r.sellingPrice,
    purchasePrice: costs.get(r.variantId) ?? null,
    available: Number(r.available),
    batches: r.batches.map((b) => ({ batch: b.batch, quantity: Number(b.quantity) })),
    damaged: damaged.get(r.variantId) ?? 0,
  }));
}

/** Same shape for specific variants (prefilling a form when fixing a rejected entry). */
export async function variantOptionsByIds(ids: string[], canViewCost: boolean): Promise<VariantOption[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const [variants, grouped, damaged] = await Promise.all([
    prisma.variant.findMany({
      where: { id: { in: unique } },
      select: {
        id: true,
        sku: true,
        attributes: true,
        unitsPerBox: true,
        sqftPerBox: true,
        sellingPrice: true,
        purchasePrice: true,
        priceBasis: true,
        product: { select: { code: true, name: true } },
      },
    }),
    prisma.stockMovement.groupBy({
      by: ["variantId", "batch"],
      where: { variantId: { in: unique }, bucket: "SELLABLE" },
      _sum: { quantity: true },
    }),
    damagedByVariant(unique),
  ]);
  return variants.map((v) => {
    const batches = grouped
      .filter((g) => g.variantId === v.id && Number(g._sum.quantity ?? 0) > 0)
      .map((g) => ({ batch: g.batch, quantity: Number(g._sum.quantity ?? 0) }))
      .sort((a, b) => a.batch.localeCompare(b.batch));
    return {
      id: v.id,
      sku: v.sku,
      productCode: v.product.code,
      productName: v.product.name,
      attributes: describeAttributes(v.attributes),
      unitsPerBox: Number(v.unitsPerBox),
      sqftPerBox: Number(v.sqftPerBox),
      priceBasis: v.priceBasis,
      sellingPrice: v.sellingPrice.toFixed(2),
      purchasePrice: canViewCost ? v.purchasePrice.toFixed(2) : null,
      available: batches.reduce((a, b) => a + b.quantity, 0),
      batches,
      damaged: damaged.get(v.id) ?? 0,
    };
  });
}
