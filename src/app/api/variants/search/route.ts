import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth-guards";
import { AuthorizationError, hasPermission } from "@/lib/permissions";
import { searchVariantOptions } from "@/lib/variant-options";

export const dynamic = "force-dynamic";

/** GET /api/variants/search?q=... — product picker for entry forms (cost only for cost viewers). */
export async function GET(request: Request) {
  try {
    const session = await requirePermission("catalog:view");
    const q = new URL(request.url).searchParams.get("q") ?? "";
    const results = await searchVariantOptions(q, hasPermission(session.user.role, "catalog:view_cost"));
    return NextResponse.json({ results }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.message.startsWith("Authentication") ? 401 : 403 });
    }
    console.error("Variant search failed", error);
    return NextResponse.json({ error: "Could not search products right now." }, { status: 500 });
  }
}
