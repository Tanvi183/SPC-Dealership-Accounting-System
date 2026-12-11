import type { StockLookupResponse, StockLookupResult } from "@/lib/stock-lookup";

/** What the public Stock Lookup may show: the product and how much is in stock. No prices. */
export type PublicStockResult = Pick<
  StockLookupResult,
  "variantId" | "productCode" | "productName" | "categoryName" | "sku" | "attributes" | "unitsPerBox" | "sqftPerBox" | "available" | "availableLabel" | "boxNote" | "status"
>;

export interface PublicStockResponse {
  query: string;
  results: PublicStockResult[];
  truncated: boolean;
  asOf: string;
}

/**
 * Picks the public fields field by field, so selling and cost prices, low-stock levels and batches
 * never leave the server, and a field added to the lookup later is never published by accident.
 */
export function toPublicStock(data: StockLookupResponse): PublicStockResponse {
  return {
    query: data.query,
    truncated: data.truncated,
    asOf: data.asOf,
    results: data.results.map((r) => ({
      variantId: r.variantId,
      productCode: r.productCode,
      productName: r.productName,
      categoryName: r.categoryName,
      sku: r.sku,
      attributes: r.attributes,
      unitsPerBox: r.unitsPerBox,
      sqftPerBox: r.sqftPerBox,
      available: r.available,
      availableLabel: r.availableLabel,
      boxNote: r.boxNote,
      status: r.status,
    })),
  };
}
