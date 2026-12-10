import { NextResponse } from "next/server";
import { searchStock, type StockLookupResult } from "@/lib/stock-lookup";

export const dynamic = "force-dynamic";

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
 * GET /api/public/stock-lookup?q=... — the public home page's search. Open to anyone without
 * signing in, so it returns only quantities: selling and cost prices, low-stock levels and batches
 * are left out on the server (picked field by field, so a new field is never published by accident).
 */
export async function GET(request: Request) {
  try {
    const q = (new URL(request.url).searchParams.get("q") ?? "").slice(0, 100);
    const data = await searchStock(q);
    const body: PublicStockResponse = {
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
    return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Public stock lookup failed", error);
    return NextResponse.json({ error: "Could not search stock right now." }, { status: 500 });
  }
}
