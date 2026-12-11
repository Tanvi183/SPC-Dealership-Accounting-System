import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { type Decimal, ZERO, dec } from "@/lib/money";
import { boxNote, formatPieces, isLowStock, stockInAlertUnit } from "@/lib/ledger";

/**
 * Read-only product/stock search for the sales team. Never returns purchase price or profit:
 * only what is needed to answer a customer ("do we have it, how much, at what price").
 */

export type StockStatus = "IN_STOCK" | "LOW" | "OUT";

export interface StockLookupBatch {
  batch: string;
  /** Whole pieces. */
  quantity: string;
  /** e.g. "12 box + 3 pcs". */
  label: string;
}

export interface StockLookupResult {
  variantId: string;
  productCode: string;
  productName: string;
  categoryName: string;
  sku: string;
  attributes: string;
  /** Pieces in one box. */
  unitsPerBox: string;
  sqftPerBox: string;
  /** Selling price per piece or per sq ft (see priceBasis). */
  sellingPrice: string;
  priceBasis: "PIECE" | "SQFT";
  /** Sellable whole pieces. Damaged stock is not counted. */
  available: string;
  /** e.g. "1,250 pcs". */
  availableLabel: string;
  /** Optional reference for people who think in boxes, e.g. "≈ 104 box + 2 pcs"; null when not useful. */
  boxNote: string | null;
  /** Low-stock level in pieces. */
  lowStockLevel: string;
  status: StockStatus;
  batches: StockLookupBatch[];
}

export interface StockLookupResponse {
  query: string;
  results: StockLookupResult[];
  /** True when more rows matched than are shown, so the UI can ask for a more specific search. */
  truncated: boolean;
  asOf: string;
}

export const MAX_RESULTS = 20;
const MAX_TERMS = 5;
const MAX_TERM_LENGTH = 40;

/** Splits a search into lowercase words; every word must match. Empty when nothing usable. */
export function parseSearchTerms(input: string): string[] {
  return input
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.slice(0, MAX_TERM_LENGTH))
    .filter(Boolean)
    .slice(0, MAX_TERMS);
}

/** Lower rank = better match: exact code/SKU, then prefix, then contains, then name matches. */
export function matchRank(
  query: string,
  item: { productCode: string; sku: string; productName: string }
): number {
  const q = query.trim().toLowerCase();
  const code = item.productCode.toLowerCase();
  const sku = item.sku.toLowerCase();
  const name = item.productName.toLowerCase();
  if (code === q || sku === q) return 0;
  if (code.startsWith(q) || sku.startsWith(q)) return 1;
  if (code.includes(q) || sku.includes(q)) return 2;
  if (name.startsWith(q)) return 3;
  if (name.includes(q)) return 4;
  return 5; // matched only through separate words
}

/**
 * Status from sellable pieces and the low-stock level. `inAlertUnit` is the same stock in the
 * level's unit (sq ft for products with coverage); it defaults to the pieces.
 */
export function stockStatus(pieces: Decimal, lowStockLevel: Decimal, inAlertUnit: Decimal = pieces): StockStatus {
  if (pieces.lte(0)) return "OUT";
  if (isLowStock(inAlertUnit, lowStockLevel)) return "LOW";
  return "IN_STOCK";
}

/** Turns a variant's attributes JSON (e.g. {"size":"60x60","color":"Grey"}) into "60x60 · Grey". */
export function describeAttributes(attributes: unknown): string {
  if (!attributes || typeof attributes !== "object" || Array.isArray(attributes)) return "";
  return Object.values(attributes as Record<string, unknown>)
    .filter((v): v is string | number => typeof v === "string" || typeof v === "number")
    .map(String)
    .filter((v) => v.trim() !== "")
    .join(" · ");
}

function trimQty(value: Decimal): string {
  return value.toDecimalPlaces(4).toString();
}

export async function searchStock(rawQuery: string): Promise<StockLookupResponse> {
  const query = rawQuery.trim().slice(0, 100);
  const terms = parseSearchTerms(query);
  const asOf = new Date().toISOString();
  if (terms.length === 0) return { query, results: [], truncated: false, asOf };

  const where: Prisma.VariantWhereInput = {
    isActive: true,
    deletedAt: null,
    product: { isActive: true, deletedAt: null },
    AND: terms.map((term) => ({
      OR: [
        { sku: { contains: term, mode: "insensitive" } },
        { barcode: { equals: term, mode: "insensitive" } },
        { product: { code: { contains: term, mode: "insensitive" } } },
        { product: { name: { contains: term, mode: "insensitive" } } },
      ],
    })),
  };

  // Fetch a few extra so ranking (done in memory) can pull the best matches to the top.
  const variants = await prisma.variant.findMany({
    where,
    take: 100,
    orderBy: [{ product: { code: "asc" } }, { sku: "asc" }],
    select: VARIANT_SELECT,
  });

  const ranked = variants
    .map((v) => ({
      v,
      rank: matchRank(query, { productCode: v.product.code, sku: v.sku, productName: v.product.name }),
    }))
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.v.product.code.localeCompare(b.v.product.code) ||
        a.v.sku.localeCompare(b.v.sku)
    );
  const truncated = ranked.length > MAX_RESULTS;
  const top = ranked.slice(0, MAX_RESULTS).map((r) => r.v);
  if (top.length === 0) return { query, results: [], truncated: false, asOf };
  return { query, results: await withStock(top), truncated, asOf };
}

/**
 * Every active product with its stock, ordered by product code: the public home page lists them
 * all before anyone searches. Capped at `limit`; `truncated` says there are more.
 */
export async function listStock(limit = 500): Promise<StockLookupResponse> {
  const asOf = new Date().toISOString();
  const variants = await prisma.variant.findMany({
    where: { isActive: true, deletedAt: null, product: { isActive: true, deletedAt: null } },
    take: limit + 1,
    orderBy: [{ product: { code: "asc" } }, { sku: "asc" }],
    select: VARIANT_SELECT,
  });
  const truncated = variants.length > limit;
  const top = variants.slice(0, limit);
  return { query: "", results: top.length ? await withStock(top) : [], truncated, asOf };
}

const VARIANT_SELECT = {
  id: true,
  sku: true,
  attributes: true,
  unitsPerBox: true,
  sqftPerBox: true,
  sellingPrice: true,
  priceBasis: true,
  lowStockLevel: true,
  product: { select: { code: true, name: true, category: { select: { name: true } } } },
} satisfies Prisma.VariantSelect;

type LookupVariant = Prisma.VariantGetPayload<{ select: typeof VARIANT_SELECT }>;

/** Current stock (sum of approved movements, by batch) for the given variants, in their order. */
async function withStock(top: LookupVariant[]): Promise<StockLookupResult[]> {
  // One grouped query gives every shown variant's stock by batch (current stock = sum of movements).
  const grouped = await prisma.stockMovement.groupBy({
    by: ["variantId", "batch"],
    where: { variantId: { in: top.map((v) => v.id) }, bucket: "SELLABLE" },
    _sum: { quantity: true },
  });
  const byVariant = new Map<string, Array<{ batch: string; quantity: Decimal }>>();
  for (const g of grouped) {
    const list = byVariant.get(g.variantId) ?? [];
    list.push({ batch: g.batch, quantity: dec(g._sum.quantity ?? ZERO) });
    byVariant.set(g.variantId, list);
  }

  const results: StockLookupResult[] = top.map((v) => {
    const rows = byVariant.get(v.id) ?? [];
    const total = rows.reduce((acc, r) => acc.plus(r.quantity), ZERO);
    const low = dec(v.lowStockLevel);
    return {
      variantId: v.id,
      productCode: v.product.code,
      productName: v.product.name,
      categoryName: v.product.category.name,
      sku: v.sku,
      attributes: describeAttributes(v.attributes),
      unitsPerBox: trimQty(dec(v.unitsPerBox)),
      sqftPerBox: trimQty(dec(v.sqftPerBox)),
      sellingPrice: dec(v.sellingPrice).toFixed(2),
      priceBasis: v.priceBasis,
      available: trimQty(total),
      availableLabel: formatPieces(total),
      boxNote: boxNote(total, v),
      lowStockLevel: trimQty(low),
      status: stockStatus(total, low, stockInAlertUnit(total, v)),
      batches: rows
        .filter((r) => r.quantity.gt(0))
        .sort((a, b) => a.batch.localeCompare(b.batch))
        .map((r) => ({ batch: r.batch, quantity: trimQty(r.quantity), label: formatPieces(r.quantity) })),
    };
  });
  return results;
}
