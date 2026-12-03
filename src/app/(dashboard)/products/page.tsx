import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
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
    const [dbCategories, dbSetting] = await Promise.all([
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
    ]);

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
          baseUnit: "PIECE",
          unitsPerBox: Number(v.unitsPerBox),
          sqftPerBox: Number(v.sqftPerBox),
          purchasePrice: canViewCost ? Number(v.purchasePrice) : null,
          sellingPrice: Number(v.sellingPrice),
          lowStockLevel: Number(v.lowStockLevel),
          attributes:
            v.attributes && typeof v.attributes === "object" && !Array.isArray(v.attributes)
              ? (v.attributes as Record<string, string>)
              : {},
          priceHistory: v.priceHistory.map((ph) => ({
            id: ph.id,
            purchasePrice: canViewCost ? Number(ph.purchasePrice) : null,
            sellingPrice: Number(ph.sellingPrice),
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
          select: { id: true, code: true, name: true, deletedAt: true },
        }),
        prisma.variant.findMany({
          where: { OR: [{ isActive: false }, { deletedAt: { not: null } }] },
          orderBy: { updatedAt: "desc" },
          select: { id: true, sku: true, deletedAt: true },
        }),
      ]);

      archivedItems = [
        ...archCats.map((c) => ({
          entity: "Category" as const,
          id: c.id,
          label: c.name,
          deletedAt: c.deletedAt ? c.deletedAt.toISOString() : null,
        })),
        ...archProds.map((p) => ({
          entity: "Product" as const,
          id: p.id,
          label: `${p.code} — ${p.name}`,
          deletedAt: p.deletedAt ? p.deletedAt.toISOString() : null,
        })),
        ...archVars.map((v) => ({
          entity: "Variant" as const,
          id: v.id,
          label: v.sku,
          deletedAt: v.deletedAt ? v.deletedAt.toISOString() : null,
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
        title="Product Catalog"
        description={
          canManage
            ? "Manage Categories (with custom fields), Products/Designs, and Variants with box/piece/sq ft conversion and price history."
            : canRequestChange
              ? "View SPC categories, designs, and unit conversions, or submit structured catalog & price change requests for Admin approval."
              : "View-only catalog of SPC categories, designs, variants, unit conversions, and current prices."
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
