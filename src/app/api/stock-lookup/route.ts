import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { searchStock } from "@/lib/stock-lookup";

export const dynamic = "force-dynamic";

/** GET /api/stock-lookup?q=... — read-only stock search for any signed-in role that can view the catalog. */
export async function GET(request: Request) {
  try {
    await requirePermission("catalog:view");
    const q = new URL(request.url).searchParams.get("q") ?? "";
    const data = await searchStock(q);
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AuthorizationError) {
      const status = error.message.startsWith("Authentication") ? 401 : 403;
      return NextResponse.json({ error: error.message }, { status });
    }
    console.error("Stock lookup failed", error);
    return NextResponse.json({ error: "Could not search stock right now." }, { status: 500 });
  }
}
