import { requirePagePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/page-header";
import { StockLookupClient } from "./lookup-client";

export default async function StockLookupPage() {
  await requirePagePermission("catalog:view");

  let currency: "BDT" | "USD" = "BDT";
  try {
    const setting = await prisma.setting.findUnique({ where: { id: "default" }, select: { currency: true } });
    if (setting?.currency === "USD") currency = "USD";
  } catch {
    // Fall back to the default currency; the search itself reports its own errors.
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Stock Lookup"
        description="Type a product code, SKU or name to see what is in stock right now."
      />
      <StockLookupClient currency={currency} />
    </div>
  );
}
