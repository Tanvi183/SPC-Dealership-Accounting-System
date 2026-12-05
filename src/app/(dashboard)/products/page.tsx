import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { HISTORY_REASON, variantsWithHistory } from "@/lib/catalog-history";
import { PageHeader } from "@/components/page-header";
import { LoadErrorBanner } from "@/components/load-error-banner";
import {
  CatalogClient,
  type ArchivedCatalogItem,
  type CatalogCategoryNode,
} from "./catalog-client";

export default async function ProductsPage() {
  const session = await requirePagePermission("catalog:view");
  const canManage = hasPermission(session.user.role, "catalog:manage");
  const canRequestChange =
    !canManage && hasPermission(session.user.role, "entries:request_change");
  // Cost prices never leave the server for roles without this permission (Managers).
  const canViewCost = hasPermission(session.user.role, "catalog:view_cost");

  let categories: CatalogCategoryNode[] = [];
  let archivedItems: ArchivedCatalogItem[] = [];
  let currency: "BDT" | "USD" = "BDT";

  let loadError = false;
  try {
    const [dbCategories, dbSetting, stockRows] = await Promise.all([
      prisma.category.findMany({
        where: { isActive: true, deletedAt: null },
        orderBy: { name: "asc" },
        include: {
          products: {
            where: { isActive: true, deletedAt: null },
            orderBy: { code: "asc" },
            include: {
              variants: {
                where: { isActive: true, deletedAt: null },
                orderBy: { sku: "asc" },
                include: {
                  priceHistory: {
                    orderBy: { effectiveFrom: "desc" },
                    take: 10,
                    include: {
                      changedBy: { select: { name: true } },
                    },
                  },
                },
              },
            },
          },
        },
      }),
      prisma.setting.findUnique({
        where: { id: "default" },
        select: { currency: true },
      }),
      // Sellable pieces on hand per variant (approved ledger rows only).
      prisma.stockMovement.groupBy({ by: ["variantId"], where: { bucket: "SELLABLE" }, _sum: { quantity: true } }),
    ]);
    const stockOf = new Map(stockRows.map((r) => [r.variantId, Number(r._sum.quantity ?? 0)]));

    if (dbSetting?.currency === "USD") {
      currency = "USD";
    }

    categories = dbCategories.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      fieldDefinitions: Array.isArray(c.fieldDefinitions)
        ? (c.fieldDefinitions as Array<{
            key: string;
            label: string;
            type?: "text" | "number";
            required?: boolean;
          }>)
        : [],
      products: c.products.map((p) => ({
        id: p.id,
        categoryId: p.categoryId,
        code: p.code,
        name: p.name,
        image: p.image,
        description: p.description,
        variants: p.variants.map((v) => ({
          id: v.id,
          sku: v.sku,
          barcode: v.barcode,
          imageUrl: v.imageUrl,
          baseUnit: "PIECE",
          unitsPerBox: Number(v.unitsPerBox),
          sqftPerBox: Number(v.sqftPerBox),
          priceBasis: v.priceBasis,
          purchasePrice: canViewCost ? Number(v.purchasePrice) : null,
          sellingPrice: Number(v.sellingPrice),
          lowStockLevel: Number(v.lowStockLevel),
          stock: stockOf.get(v.id) ?? 0,
          attributes:
            v.attributes && typeof v.attributes === "object" && !Array.isArray(v.attributes)
              ? (v.attributes as Record<string, string>)
              : {},
          priceHistory: v.priceHistory.map((ph) => ({
            id: ph.id,
            purchasePrice: canViewCost ? Number(ph.purchasePrice) : null,
            sellingPrice: Number(ph.sellingPrice),
            priceBasis: ph.priceBasis,
            effectiveFrom: ph.effectiveFrom.toISOString(),
            changedByName: ph.changedBy.name,
          })),
        })),
      })),
    }));

    if (canManage) {
      const [archCats, archProds, archVars] = await Promise.all([
        prisma.category.findMany({
          where: { OR: [{ isActive: false }, { deletedAt: { not: null } }] },
          orderBy: { updatedAt: "desc" },
          select: { id: true, name: true, deletedAt: true },
        }),
        prisma.product.findMany({
          where: { OR: [{ isActive: false }, { deletedAt: { not: null } }] },
          orderBy: { updatedAt: "desc" },
          select: { id: true, code: true, name: true, deletedAt: true, categoryId: true },
        }),
        prisma.variant.findMany({
          where: { OR: [{ isActive: false }, { deletedAt: { not: null } }] },
          orderBy: { updatedAt: "desc" },
          select: { id: true, sku: true, deletedAt: true, productId: true },
        }),
      ]);

      // Which archived items were ever used (those can never be deleted, only kept or restored).
      const underArchived = await prisma.variant.findMany({
        where: { OR: [{ product: { categoryId: { in: archCats.map((c) => c.id) } } }, { productId: { in: archProds.map((p) => p.id) } }] },
        select: { id: true, productId: true, product: { select: { categoryId: true } } },
      });
      const used = await variantsWithHistory([...underArchived.map((v) => v.id), ...archVars.map((v) => v.id)]);
      const usedProducts = new Set(underArchived.filter((v) => used.has(v.id)).map((v) => v.productId));
      const usedCats = new Set(underArchived.filter((v) => used.has(v.id)).map((v) => v.product.categoryId));
      // A product's hidden item is archived with it: list the product only.
      const archivedProductIds = new Set(archProds.map((p) => p.id));

      archivedItems = [
        ...archCats.map((c) => ({
          entity: "Category" as const,
          id: c.id,
          label: c.name,
          deletedAt: c.deletedAt ? c.deletedAt.toISOString() : null,
          locked: usedCats.has(c.id) ? HISTORY_REASON : undefined,
        })),
        ...archProds.map((p) => ({
          entity: "Product" as const,
          id: p.id,
          label: `${p.code} — ${p.name}`,
          deletedAt: p.deletedAt ? p.deletedAt.toISOString() : null,
          locked: usedProducts.has(p.id) ? HISTORY_REASON : undefined,
        })),
        ...archVars.filter((v) => !archivedProductIds.has(v.productId)).map((v) => ({
          entity: "Variant" as const,
          id: v.id,
          label: v.sku,
          deletedAt: v.deletedAt ? v.deletedAt.toISOString() : null,
          locked: used.has(v.id) ? HISTORY_REASON : undefined,
        })),
      ];
    }
  } catch (error) {
    loadError = true;
    console.error("Failed to load the product catalog:", error);
    categories = [];
    archivedItems = [];
  }

  return (
    <div>
      <PageHeader
        title="Products"
        description={
          canManage
            ? "Pick a category, then click a product to see and manage its stock and prices."
            : canRequestChange
              ? "Browse products and prices. Changes you suggest go to the Admin for approval."
              : "Browse products and current prices."
        }
      />
      {loadError && <LoadErrorBanner what="the product catalog" />}
      <CatalogClient
        categories={categories}
        archivedItems={archivedItems}
        canManage={canManage}
        canRequestChange={canRequestChange}
        canViewCost={canViewCost}
        currency={currency}
      />
    </div>
  );
}
