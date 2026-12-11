import { NextResponse } from "next/server";
import { searchStock } from "@/lib/stock-lookup";
import { toPublicStock } from "@/lib/public-stock";

export type { PublicStockResponse, PublicStockResult } from "@/lib/public-stock";

export const dynamic = "force-dynamic";

/**
 * GET /api/public/stock-lookup?q=... — the public home page's search. Open to anyone without
 * signing in, so it returns only quantities (see toPublicStock): no prices, low-stock levels or batches.
 */
export async function GET(request: Request) {
  try {
    const q = (new URL(request.url).searchParams.get("q") ?? "").slice(0, 100);
    return NextResponse.json(toPublicStock(await searchStock(q)), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Public stock lookup failed", error);
    return NextResponse.json({ error: "Could not search stock right now." }, { status: 500 });
  }
}
