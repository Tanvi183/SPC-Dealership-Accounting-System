"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { handleActionError, requirePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { UserFacingError } from "@/lib/errors";
import { dec } from "@/lib/money";
import {
  UPDATE_KEYS,
  changedKeys,
  describeConflicts,
  findConflicts,
  mergeAttributes,
  readAttributes,
  readFieldDefinitions,
  validateAttributes,
  type CategoryFieldDef,
  type FieldValues,
} from "@/lib/catalog/change-requests";
import {
  categoryFieldSchema,
  createCatalogChangeRequestSchema,
  createCategorySchema,
  createProductSchema,
  createVariantSchema,
  piecesPerBoxSchema,
  sqftPerBoxSchema,
  purchasePriceSchema,
  sellingPriceSchema,
  updateCategorySchema,
  updateProductSchema,
  updateVariantSchema,
} from "@/lib/validators";
import { getRequestIp } from "@/lib/audit";
import { RECEIPT_PATH } from "@/lib/receipts";
import { variantsWithHistory } from "@/lib/catalog-history";
import { unitsPerBoxChangeBlocked } from "@/lib/stock-ledger";
import { hasValidUnitsPerBox } from "@/lib/ledger";

export interface CatalogActionResult {
  ok: boolean;
  error?: string;
  code?: "FORBIDDEN";
}

/** A broken catalog rule; its message is shown to the user as-is. */
class BusinessRuleError extends UserFacingError {
  constructor(message: string) {
    super(message);
    this.name = "BusinessRuleError";
  }
}

function handleCatalogError(error: unknown, fallbackMessage: string): CatalogActionResult {
  return handleActionError(error, fallbackMessage);
}

type Tx = Prisma.TransactionClient;
type VariantDb = Pick<Tx, "variant">;

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

function toFieldKey(input: string): string {
  return slugify(input).replace(/-/g, "_");
}

function nonEmptyOr<T>(val: FormDataEntryValue | null, fallback: T): FormDataEntryValue | T {
  const str = String(val ?? "").trim();
  return str === "" ? fallback : str;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function firstIssue(result: { success: false; error: z.ZodError }, fallback: string): string {
  return result.error.issues[0]?.message ?? fallback;
}

/**
 * Preserves explicit stable field keys (N5 fix), derives keys from labels only when blank,
 * and rejects duplicate keys.
 */
function parseCategoryFieldsFromForm(formData: FormData):
  | { ok: true; data: Array<z.infer<typeof categoryFieldSchema>> }
  | { ok: false; error: string } {
  const fieldsJsonRaw = String(formData.get("fieldDefinitionsJson") ?? "").trim();

  if (fieldsJsonRaw) {
    try {
      const rawArr = JSON.parse(fieldsJsonRaw);
      if (!Array.isArray(rawArr)) {
        return { ok: false, error: "Invalid custom field definitions." };
      }

      const normalized = rawArr.map((item: Record<string, unknown>) => {
        const label = String(item?.label ?? "").trim();
        const rawKey = String(item?.key ?? "").trim();
        const key = toFieldKey(rawKey || label);
        return {
          key,
          label,
          type: item?.type === "number" ? ("number" as const) : ("text" as const),
          required: Boolean(item?.required),
        };
      });

      const validated = z.array(categoryFieldSchema).safeParse(normalized);
      if (!validated.success) {
        return { ok: false, error: firstIssue(validated, "Invalid custom field definitions.") };
      }

      const keys = validated.data.map((f) => f.key);
      if (new Set(keys).size !== keys.length) {
        return {
          ok: false,
          error: "Custom field keys must be unique (two fields resolved to the same key).",
        };
      }

      return { ok: true, data: validated.data };
    } catch {
      return { ok: false, error: "Malformed custom field definitions." };
    }
  }

  const customFieldsRaw = String(formData.get("customFields") ?? "").trim();
  const data = customFieldsRaw
    ? customFieldsRaw
        .split(",")
        .map((label) => label.trim())
        .filter(Boolean)
        .map((label) => ({
          key: toFieldKey(label),
          label,
          type: "text" as const,
          required: false,
        }))
    : [];

  const keys = data.map((f) => f.key);
  if (new Set(keys).size !== keys.length) {
    return { ok: false, error: "Custom field keys must be unique." };
  }

  return { ok: true, data };
}

/** Raw attr_<key> values from a form for the category's fields (blank ones omitted). */
function readAttributesFromForm(fieldDefs: CategoryFieldDef[], formData: FormData): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const field of fieldDefs) {
    const val = String(formData.get(`attr_${field.key}`) ?? "").trim();
    if (val) attributes[field.key] = val;
  }
  return attributes;
}

function formHasAttributeFields(fieldDefs: CategoryFieldDef[], formData: FormData): boolean {
  return fieldDefs.some((f) => formData.has(`attr_${f.key}`));
}

/** Validates required and numeric custom attributes against the parent Category schema (M3 fix). */
function extractAndValidateAttributes(
  fieldDefs: CategoryFieldDef[],
  categoryName: string,
  formData: FormData
): { ok: true; attributes: Record<string, string> } | { ok: false; error: string } {
  const attributes = readAttributesFromForm(fieldDefs, formData);
  const problem = validateAttributes(fieldDefs, attributes, categoryName);
  return problem ? { ok: false, error: problem } : { ok: true, attributes };
}

/**
 * A category's required/numeric fields must hold for the variants already under it. Otherwise
 * marking a field required (or adding a new required field) leaves existing variants invalid.
 * Workflow for a new required field: add it as optional, fill each variant, then make it required.
 */
async function assertExistingVariantsSatisfyFields(
  db: VariantDb,
  categoryId: string,
  fieldDefs: CategoryFieldDef[]
): Promise<void> {
  const checked = fieldDefs.filter((f) => f.required || f.type === "number");
  if (checked.length === 0) return;

  const variants = await db.variant.findMany({
    where: {
      isActive: true,
      deletedAt: null,
      product: { categoryId, isActive: true, deletedAt: null },
    },
    select: { sku: true, attributes: true },
  });

  for (const field of checked) {
    const offending = variants
      .filter((v) => validateAttributes([field], readAttributes(v.attributes), "") !== null)
      .map((v) => v.sku);

    if (offending.length > 0) {
      const sample = offending.slice(0, 5).join(", ");
      const more = offending.length > 5 ? ` and ${offending.length - 5} more` : "";
      throw new BusinessRuleError(
        `Field "${field.label}" would be invalid for ${offending.length} existing variant(s) (${sample}${more}). ` +
          `Add it as optional and a valid value on those variants first.`
      );
    }
  }
}

/**
 * Variant attributes follow their category's field definitions, so a product that already has
 * variants (active or archived) cannot be moved to a different category.
 */
async function assertProductCategoryChangeAllowed(
  db: VariantDb,
  product: { id: string; categoryId: string },
  nextCategoryId: string
): Promise<void> {
  if (product.categoryId === nextCategoryId) return;
  const variantCount = await db.variant.count({ where: { productId: product.id } });
  if (variantCount > 0) {
    throw new BusinessRuleError(
      "This product already has variants built on its current category's fields, so it cannot change category. Create the design under the new category instead."
    );
  }
}

/**
 * Archiving hides a variant from Stock Lookup and new entries, so stock still on hand (sellable or
 * damaged) would silently disappear from view. Clear it with a stock adjustment first.
 */
async function assertNoStockOnHand(tx: Pick<Tx, "stockMovement" | "variant">, variantIds: string[]): Promise<void> {
  if (variantIds.length === 0) return;
  const grouped = await tx.stockMovement.groupBy({
    by: ["variantId", "bucket"],
    where: { variantId: { in: variantIds } },
    _sum: { quantity: true },
  });
  const withStock = [
    ...new Set(grouped.filter((g) => g._sum.quantity && !dec(g._sum.quantity).isZero()).map((g) => g.variantId)),
  ];
  if (withStock.length === 0) return;
  const skus = await tx.variant.findMany({ where: { id: { in: withStock } }, select: { sku: true } });
  const sample = skus.slice(0, 5).map((v) => v.sku).join(", ");
  const more = skus.length > 5 ? ` and ${skus.length - 5} more` : "";
  throw new BusinessRuleError(
    `Cannot archive: ${sample}${more} still ha${skus.length === 1 ? "s" : "ve"} stock on hand. ` +
      "Sell, return or adjust the stock to zero first."
  );
}

/** Current values of a variant in the shape stored in change requests (decimals as strings). */
function variantValues(v: {
  sku: string;
  unitsPerBox: Prisma.Decimal;
  sqftPerBox: Prisma.Decimal;
  purchasePrice: Prisma.Decimal;
  sellingPrice: Prisma.Decimal;
  lowStockLevel: Prisma.Decimal;
  attributes: Prisma.JsonValue;
}): FieldValues {
  return {
    sku: v.sku,
    unitsPerBox: v.unitsPerBox.toString(),
    sqftPerBox: v.sqftPerBox.toString(),
    purchasePrice: v.purchasePrice.toString(),
    sellingPrice: v.sellingPrice.toString(),
    lowStockLevel: v.lowStockLevel.toString(),
    attributes: readAttributes(v.attributes),
  };
}

function productValues(p: { categoryId: string; code: string; name: string; description: string | null }): FieldValues {
  return { categoryId: p.categoryId, code: p.code, name: p.name, description: p.description ?? "" };
}

function categoryValues(c: { name: string; description: string | null; fieldDefinitions: Prisma.JsonValue }): FieldValues {
  return {
    name: c.name,
    description: c.description ?? "",
    fieldDefinitions: readFieldDefinitions(c.fieldDefinitions),
  };
}

const LABELS: Record<string, string> = {
  sku: "SKU",
  unitsPerBox: "pieces per box",
  sqftPerBox: "sq ft per box",
  purchasePrice: "purchase price",
  sellingPrice: "selling price",
  lowStockLevel: "low-stock level",
  attributes: "attributes",
  categoryId: "category",
  code: "code",
  name: "name",
  description: "description",
  fieldDefinitions: "custom fields",
};

function describeChangedKeys(keys: string[]): string {
  return keys.map((k) => LABELS[k] ?? k).join(", ");
}

function revalidateCatalog(...extra: string[]) {
  revalidatePath("/products");
  revalidatePath("/stock-lookup");
  revalidatePath("/audit-log");
  for (const p of extra) revalidatePath(p);
}

// ---------------------------------------------------------------------------------------------
// Admin: direct catalog management
// ---------------------------------------------------------------------------------------------

export async function createCategoryAction(formData: FormData): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("catalog:manage");

    const fieldsRes = parseCategoryFieldsFromForm(formData);
    if (!fieldsRes.ok) return { ok: false, error: fieldsRes.error };

    const parsed = createCategorySchema.safeParse({
      name: formData.get("name"),
      description: formData.get("description") || "",
      fieldDefinitions: fieldsRes.data,
    });

    if (!parsed.success) {
      return { ok: false, error: firstIssue(parsed, "Invalid category") };
    }

    const slug = slugify(parsed.data.name);
    const existing = await prisma.category.findFirst({
      where: { OR: [{ name: parsed.data.name }, { slug }] },
    });
    if (existing) {
      return {
        ok: false,
        error: existing.deletedAt
          ? "An archived category already uses this name. Restore it from the archive instead."
          : "A category with this name already exists.",
      };
    }

    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      const category = await tx.category.create({
        data: {
          name: parsed.data.name,
          slug,
          description: parsed.data.description || null,
          fieldDefinitions: parsed.data.fieldDefinitions,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "CATEGORY_CREATED",
          entity: "Category",
          entityId: category.id,
          after: {
            name: category.name,
            slug: category.slug,
            fieldDefinitions: parsed.data.fieldDefinitions,
          },
          ip,
        },
      });
    });

    revalidateCatalog("/dashboard");
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, "Failed to create category.");
  }
}

export async function updateCategoryAction(
  categoryId: string,
  formData: FormData
): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("catalog:manage");

    const fieldsRes = parseCategoryFieldsFromForm(formData);
    if (!fieldsRes.ok) return { ok: false, error: fieldsRes.error };

    const parsed = updateCategorySchema.safeParse({
      name: formData.get("name"),
      description: formData.get("description") || "",
      fieldDefinitions: fieldsRes.data,
    });

    if (!parsed.success) {
      return { ok: false, error: firstIssue(parsed, "Invalid category") };
    }

    const slug = slugify(parsed.data.name);
    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      const existing = await tx.category.findFirst({
        where: { id: categoryId, isActive: true, deletedAt: null },
      });
      if (!existing) throw new BusinessRuleError("Category not found or archived.");

      const duplicate = await tx.category.findFirst({
        where: { id: { not: categoryId }, OR: [{ name: parsed.data.name }, { slug }] },
      });
      if (duplicate) throw new BusinessRuleError("Another category already uses this name.");

      await assertExistingVariantsSatisfyFields(tx, categoryId, parsed.data.fieldDefinitions);

      const updated = await tx.category.update({
        where: { id: categoryId },
        data: {
          name: parsed.data.name,
          slug,
          description: parsed.data.description || null,
          fieldDefinitions: parsed.data.fieldDefinitions,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "CATEGORY_UPDATED",
          entity: "Category",
          entityId: categoryId,
          before: {
            name: existing.name,
            description: existing.description,
            fieldDefinitions: existing.fieldDefinitions as Prisma.InputJsonValue,
          },
          after: {
            name: updated.name,
            description: updated.description,
            fieldDefinitions: parsed.data.fieldDefinitions,
          },
          ip,
        },
      });
    });

    revalidateCatalog();
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, "Failed to update category.");
  }
}

export async function createProductAction(formData: FormData): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("catalog:manage");

    const parsed = createProductSchema.safeParse({
      categoryId: formData.get("categoryId"),
      code: formData.get("code"),
      name: formData.get("name"),
      image: formData.get("image") || "",
      description: formData.get("description") || "",
    });

    if (!parsed.success) {
      return { ok: false, error: firstIssue(parsed, "Invalid product") };
    }

    const category = await prisma.category.findFirst({
      where: { id: parsed.data.categoryId, isActive: true, deletedAt: null },
    });
    if (!category) {
      return { ok: false, error: "Selected category is not active." };
    }

    const existing = await prisma.product.findUnique({ where: { code: parsed.data.code } });
    if (existing) {
      return {
        ok: false,
        error: existing.deletedAt
          ? `Product code "${parsed.data.code}" belongs to an archived product. Restore it from the archive instead.`
          : `Product code "${parsed.data.code}" already exists.`,
      };
    }

    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          categoryId: parsed.data.categoryId,
          code: parsed.data.code,
          name: parsed.data.name,
          image: parsed.data.image || null,
          description: parsed.data.description || null,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "PRODUCT_CREATED",
          entity: "Product",
          entityId: product.id,
          after: {
            code: product.code,
            name: product.name,
            categoryId: product.categoryId,
          },
          ip,
        },
      });
    });

    revalidateCatalog("/dashboard");
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, "Failed to create product.");
  }
}

/**
 * One product = one stock item. Creates the product and its single variant (SKU = product code)
 * together, so the user fills in one form. The variant stays underneath because the stock ledger,
 * prices and sales all work on variants.
 */
/**
 * Per sq ft pricing needs the coverage, and so does a low stock alert, which the product form takes
 * in sq ft (lib/ledger lowStockUnit). The form sends coverage blank when it is not measured.
 */
function requireCoverage(basis: "PIECE" | "SQFT", sqftPerBoxInput: FormDataEntryValue | null, lowStockInput?: FormDataEntryValue | null): string | null {
  const n = Number(String(sqftPerBoxInput ?? "").trim());
  const hasCoverage = Number.isFinite(n) && n > 0 && n !== 1; // 1 is the "not measured" value
  if (basis === "SQFT" && !(Number.isFinite(n) && n > 0)) return "Products priced per sq ft need the coverage (sq ft per piece).";
  if (Number(String(lowStockInput ?? "").trim()) > 0 && !hasCoverage) return "Enter the coverage (sq ft per piece): the low stock alert is counted in sq ft.";
  return null;
}

export async function createItemAction(formData: FormData): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("catalog:manage");

    const parsedProduct = createProductSchema.safeParse({
      categoryId: formData.get("categoryId"),
      code: formData.get("code"),
      name: formData.get("name"),
      image: formData.get("image") || "",
      description: formData.get("description") || "",
    });
    if (!parsedProduct.success) return { ok: false, error: firstIssue(parsedProduct, "Invalid product") };

    const category = await prisma.category.findFirst({ where: { id: parsedProduct.data.categoryId, isActive: true, deletedAt: null } });
    if (!category) return { ok: false, error: "Selected category is not active." };

    const fieldDefs = readFieldDefinitions(category.fieldDefinitions);
    const attrResult = extractAndValidateAttributes(fieldDefs, category.name, formData);
    if (!attrResult.ok) return { ok: false, error: attrResult.error };

    const parsedItem = createVariantSchema.safeParse({
      productId: "new",
      sku: parsedProduct.data.code,
      baseUnit: "PIECE",
      priceBasis: formData.get("priceBasis") || "PIECE",
      unitsPerBox: formData.get("unitsPerBox"),
      sqftPerBox: formData.get("sqftPerBox"),
      purchasePrice: formData.get("purchasePrice") ?? "",
      sellingPrice: formData.get("sellingPrice") ?? "",
      lowStockLevel: formData.get("lowStockLevel") || 10,
      attributes: attrResult.attributes,
    });
    if (!parsedItem.success) return { ok: false, error: firstIssue(parsedItem, "Invalid details") };
    const coverageError = requireCoverage(parsedItem.data.priceBasis, formData.get("sqftPerBox"), formData.get("lowStockLevel"));
    if (coverageError) return { ok: false, error: coverageError };

    const code = parsedProduct.data.code;
    const [existingProduct, existingSku] = await Promise.all([
      prisma.product.findUnique({ where: { code } }),
      prisma.variant.findUnique({ where: { sku: parsedItem.data.sku } }),
    ]);
    if (existingProduct || existingSku) {
      const archived = (existingProduct?.deletedAt ?? existingSku?.deletedAt) != null;
      return {
        ok: false,
        error: archived
          ? `Code "${code}" belongs to an archived product. Restore it from the archive instead.`
          : `Code "${code}" already exists.`,
      };
    }

    const ip = await getRequestIp();
    await prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          categoryId: category.id,
          code,
          name: parsedProduct.data.name,
          image: parsedProduct.data.image || null,
          description: parsedProduct.data.description || null,
        },
      });
      const item = await tx.variant.create({
        data: {
          productId: product.id,
          sku: parsedItem.data.sku,
          baseUnit: "PIECE",
          priceBasis: parsedItem.data.priceBasis,
          unitsPerBox: parsedItem.data.unitsPerBox,
          sqftPerBox: parsedItem.data.sqftPerBox,
          purchasePrice: parsedItem.data.purchasePrice,
          sellingPrice: parsedItem.data.sellingPrice,
          lowStockLevel: parsedItem.data.lowStockLevel,
          attributes: parsedItem.data.attributes,
        },
      });
      await tx.priceHistory.create({
        data: { variantId: item.id, purchasePrice: parsedItem.data.purchasePrice, sellingPrice: parsedItem.data.sellingPrice, priceBasis: parsedItem.data.priceBasis, changedById: session.user.id },
      });
      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "PRODUCT_CREATED",
          entity: "Product",
          entityId: product.id,
          after: {
            code: product.code,
            name: product.name,
            categoryId: product.categoryId,
            sku: item.sku,
            unitsPerBox: parsedItem.data.unitsPerBox,
            priceBasis: parsedItem.data.priceBasis,
            purchasePrice: parsedItem.data.purchasePrice.toString(),
            sellingPrice: parsedItem.data.sellingPrice.toString(),
            attributes: parsedItem.data.attributes,
          },
          ip,
        },
      });
    });

    revalidateCatalog("/dashboard");
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, "Failed to create product.");
  }
}

export async function updateProductAction(
  productId: string,
  formData: FormData
): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("catalog:manage");

    const parsed = updateProductSchema.safeParse({
      categoryId: formData.get("categoryId"),
      code: formData.get("code"),
      name: formData.get("name"),
      image: formData.get("image") || "",
      description: formData.get("description") || "",
    });

    if (!parsed.success) {
      return { ok: false, error: firstIssue(parsed, "Invalid product") };
    }

    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      const existing = await tx.product.findFirst({
        where: { id: productId, isActive: true, deletedAt: null },
      });
      if (!existing) throw new BusinessRuleError("Product not found or archived.");

      const category = await tx.category.findFirst({
        where: { id: parsed.data.categoryId, isActive: true, deletedAt: null },
      });
      if (!category) throw new BusinessRuleError("Selected category is not active.");

      const duplicate = await tx.product.findFirst({
        where: { code: parsed.data.code, id: { not: productId } },
      });
      if (duplicate) throw new BusinessRuleError(`Product code "${parsed.data.code}" is already in use.`);

      await assertProductCategoryChangeAllowed(tx, existing, parsed.data.categoryId);

      const updated = await tx.product.update({
        where: { id: productId },
        data: {
          categoryId: parsed.data.categoryId,
          code: parsed.data.code,
          name: parsed.data.name,
          image: parsed.data.image || null,
          description: parsed.data.description || null,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "PRODUCT_UPDATED",
          entity: "Product",
          entityId: productId,
          before: {
            categoryId: existing.categoryId,
            code: existing.code,
            name: existing.name,
            description: existing.description,
          },
          after: {
            categoryId: updated.categoryId,
            code: updated.code,
            name: updated.name,
            description: updated.description,
          },
          ip,
        },
      });
    });

    revalidateCatalog();
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, "Failed to update product.");
  }
}

export async function createVariantAction(formData: FormData): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("catalog:manage");

    const productId = String(formData.get("productId") ?? "").trim();
    const product = await prisma.product.findFirst({
      where: { id: productId, isActive: true, deletedAt: null },
      include: { category: true },
    });

    if (!product || !product.category.isActive || product.category.deletedAt !== null) {
      return { ok: false, error: "Selected product is not active." };
    }

    const fieldDefs = readFieldDefinitions(product.category.fieldDefinitions);
    const attrResult = extractAndValidateAttributes(fieldDefs, product.category.name, formData);
    if (!attrResult.ok) {
      return { ok: false, error: attrResult.error };
    }

    const parsed = createVariantSchema.safeParse({
      productId,
      sku: formData.get("sku"),
      baseUnit: "PIECE",
      priceBasis: formData.get("priceBasis") || "PIECE",
      unitsPerBox: formData.get("unitsPerBox"),
      sqftPerBox: formData.get("sqftPerBox"),
      purchasePrice: formData.get("purchasePrice") ?? "",
      sellingPrice: formData.get("sellingPrice") ?? "",
      lowStockLevel: formData.get("lowStockLevel") || 10,
      attributes: attrResult.attributes,
    });

    if (!parsed.success) {
      return { ok: false, error: firstIssue(parsed, "Invalid variant") };
    }

    const existing = await prisma.variant.findUnique({ where: { sku: parsed.data.sku } });
    if (existing) {
      return {
        ok: false,
        error: existing.deletedAt
          ? `Variant SKU "${parsed.data.sku}" belongs to an archived variant. Restore it from the archive instead.`
          : `Variant SKU "${parsed.data.sku}" already exists.`,
      };
    }

    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      const created = await tx.variant.create({
        data: {
          productId: parsed.data.productId,
          sku: parsed.data.sku,
          baseUnit: "PIECE",
          priceBasis: parsed.data.priceBasis,
          unitsPerBox: parsed.data.unitsPerBox,
          sqftPerBox: parsed.data.sqftPerBox,
          purchasePrice: parsed.data.purchasePrice,
          sellingPrice: parsed.data.sellingPrice,
          lowStockLevel: parsed.data.lowStockLevel,
          attributes: parsed.data.attributes,
        },
      });

      await tx.priceHistory.create({
        data: {
          variantId: created.id,
          purchasePrice: parsed.data.purchasePrice,
          sellingPrice: parsed.data.sellingPrice,
          priceBasis: parsed.data.priceBasis,
          changedById: session.user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "VARIANT_CREATED",
          entity: "Variant",
          entityId: created.id,
          after: {
            sku: created.sku,
            productId: created.productId,
            baseUnit: "PIECE",
            unitsPerBox: parsed.data.unitsPerBox,
            sqftPerBox: parsed.data.sqftPerBox,
            purchasePrice: parsed.data.purchasePrice.toString(),
            sellingPrice: parsed.data.sellingPrice.toString(),
            attributes: parsed.data.attributes,
          },
          ip,
        },
      });
    });

    revalidateCatalog("/dashboard");
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, "Failed to create variant.");
  }
}

export async function updateVariantAction(
  variantId: string,
  formData: FormData
): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("catalog:manage");

    const existing = await prisma.variant.findFirst({
      where: { id: variantId, isActive: true, deletedAt: null },
      include: { product: { include: { category: true } } },
    });
    if (!existing || !existing.product.isActive || !existing.product.category.isActive) {
      return { ok: false, error: "Variant not found or archived." };
    }

    const fieldDefs = readFieldDefinitions(existing.product.category.fieldDefinitions);
    const attrResult = extractAndValidateAttributes(fieldDefs, existing.product.category.name, formData);
    if (!attrResult.ok) {
      return { ok: false, error: attrResult.error };
    }

    // Keeps legacy attribute keys that are not (or no longer) category fields (N5 fix).
    const mergedAttributes = mergeAttributes(fieldDefs, readAttributes(existing.attributes), attrResult.attributes);

    const parsed = updateVariantSchema.safeParse({
      sku: formData.get("sku"),
      baseUnit: "PIECE",
      priceBasis: formData.get("priceBasis") || undefined,
      unitsPerBox: formData.get("unitsPerBox"),
      sqftPerBox: formData.get("sqftPerBox"),
      // Blank keeps the current level instead of silently resetting it to the default
      lowStockLevel: nonEmptyOr(formData.get("lowStockLevel"), Number(existing.lowStockLevel)),
      attributes: mergedAttributes,
    });

    if (!parsed.success) {
      return { ok: false, error: firstIssue(parsed, "Invalid variant") };
    }

    const duplicate = await prisma.variant.findFirst({
      where: { sku: parsed.data.sku, id: { not: variantId } },
    });
    if (duplicate) {
      return { ok: false, error: `Variant SKU "${parsed.data.sku}" is already in use.` };
    }

    const blocked = await unitsPerBoxChangeBlocked(prisma, variantId, existing.unitsPerBox, parsed.data.unitsPerBox);
    if (blocked) return { ok: false, error: blocked };

    // Switching between per piece and per sq ft converts both prices, so they stay the same money.
    const basis = parsed.data.priceBasis ?? existing.priceBasis;
    const coverageError = requireCoverage(basis, formData.get("sqftPerBox"), formData.get("lowStockLevel"));
    if (coverageError) return { ok: false, error: coverageError };
    const switched = basis !== existing.priceBasis;
    const perPieceSqft = new Prisma.Decimal(parsed.data.sqftPerBox).div(parsed.data.unitsPerBox);
    const convert = (p: Prisma.Decimal) =>
      (basis === "SQFT" ? p.div(perPieceSqft) : p.times(perPieceSqft)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const prices = switched ? { purchasePrice: convert(existing.purchasePrice), sellingPrice: convert(existing.sellingPrice) } : null;
    if (prices && prices.sellingPrice.lte(0)) return { ok: false, error: "The converted selling price would be zero. Set the price with Change price first." };

    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      const updated = await tx.variant.update({
        where: { id: variantId },
        data: {
          ...(prices ? { ...prices, priceBasis: basis } : {}),
          sku: parsed.data.sku,
          baseUnit: "PIECE",
          unitsPerBox: parsed.data.unitsPerBox,
          sqftPerBox: parsed.data.sqftPerBox,
          lowStockLevel: parsed.data.lowStockLevel,
          attributes: parsed.data.attributes,
        },
      });

      if (prices) {
        await tx.priceHistory.create({ data: { variantId, ...prices, priceBasis: basis, changedById: session.user.id } });
      }

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "VARIANT_UPDATED",
          entity: "Variant",
          entityId: variantId,
          before: {
            sku: existing.sku,
            priceBasis: existing.priceBasis ?? "PIECE",
            purchasePrice: existing.purchasePrice?.toString() ?? null,
            sellingPrice: existing.sellingPrice?.toString() ?? null,
            unitsPerBox: existing.unitsPerBox.toString(),
            sqftPerBox: existing.sqftPerBox.toString(),
            lowStockLevel: existing.lowStockLevel.toString(),
            attributes: existing.attributes as Prisma.InputJsonValue,
          },
          after: {
            sku: updated.sku,
            ...(prices ? { priceBasis: basis, purchasePrice: prices.purchasePrice.toString(), sellingPrice: prices.sellingPrice.toString() } : {}),
            unitsPerBox: parsed.data.unitsPerBox,
            sqftPerBox: parsed.data.sqftPerBox,
            lowStockLevel: parsed.data.lowStockLevel,
            attributes: parsed.data.attributes,
          },
          ip,
        },
      });
    });

    revalidateCatalog();
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, "Failed to update variant.");
  }
}

/**
 * Admin price change. Prices arrive as the typed text and are parsed straight into exact decimals
 * (at most 2 dp): nothing is rounded silently. Unchanged prices write no history row.
 */
export async function updateVariantPricesAction(
  variantId: string,
  purchasePriceInput: string,
  sellingPriceInput: string
): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("catalog:manage");

    const purchase = purchasePriceSchema.safeParse(purchasePriceInput);
    if (!purchase.success) return { ok: false, error: firstIssue(purchase, "Enter a valid purchase price.") };
    const selling = sellingPriceSchema.safeParse(sellingPriceInput);
    if (!selling.success) return { ok: false, error: firstIssue(selling, "Enter a valid selling price.") };
    const purchasePrice = purchase.data;
    const sellingPrice = selling.data;

    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      const current = await tx.variant.findFirst({
        where: { id: variantId, isActive: true, deletedAt: null },
      });
      if (!current) throw new BusinessRuleError("Variant not found or inactive.");

      if (current.purchasePrice.equals(purchasePrice) && current.sellingPrice.equals(sellingPrice)) {
        throw new BusinessRuleError("These are already the current prices.");
      }

      await tx.variant.update({
        where: { id: variantId },
        data: { purchasePrice, sellingPrice },
      });

      await tx.priceHistory.create({
        data: { variantId, purchasePrice, sellingPrice, priceBasis: current.priceBasis, changedById: session.user.id },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "VARIANT_PRICE_UPDATED",
          entity: "Variant",
          entityId: variantId,
          before: {
            purchasePrice: current.purchasePrice.toString(),
            sellingPrice: current.sellingPrice.toString(),
          },
          after: { purchasePrice: purchasePrice.toString(), sellingPrice: sellingPrice.toString() },
          ip,
        },
      });
    });

    revalidateCatalog();
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, "Failed to update variant prices.");
  }
}

/** Admin-only: set a variant's barcode and photo (non-financial details, no approval needed). */
export async function updateVariantExtrasAction(variantId: string, barcodeInput: string, imageUrlInput: string): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("catalog:manage");
    const barcode = barcodeInput.trim();
    const imageUrl = imageUrlInput.trim();
    if (barcode && !/^[A-Za-z0-9._\- ]{1,64}$/.test(barcode)) return { ok: false, error: "Barcode can use letters, numbers, spaces, dots, dashes (max 64)." };
    if (imageUrl && !RECEIPT_PATH.test(imageUrl)) return { ok: false, error: "Upload the photo with the Upload button." };
    const ip = await getRequestIp();
    await prisma.$transaction(async (tx) => {
      const current = await tx.variant.findFirst({ where: { id: variantId, isActive: true, deletedAt: null } });
      if (!current) throw new BusinessRuleError("Variant not found or inactive.");
      if (barcode) {
        const clash = await tx.variant.findFirst({ where: { barcode: { equals: barcode, mode: "insensitive" }, NOT: { id: variantId } }, select: { sku: true } });
        if (clash) throw new BusinessRuleError(`That barcode is already used by ${clash.sku}.`);
      }
      await tx.variant.update({ where: { id: variantId }, data: { barcode: barcode || null, imageUrl: imageUrl || null } });
      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "VARIANT_EXTRAS_UPDATED",
          entity: "Variant",
          entityId: variantId,
          before: { barcode: current.barcode, imageUrl: current.imageUrl },
          after: { barcode: barcode || null, imageUrl: imageUrl || null },
          ip,
        },
      });
    });
    revalidateCatalog();
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, "Failed to save barcode and photo.");
  }
}

/**
 * Cascading soft-delete (M1 fix): archiving a Category archives its Products and Variants;
 * archiving a Product archives its Variants. All in one transaction. Refused while any affected
 * variant still has stock on hand.
 */
export async function softDeleteCatalogEntityAction(
  entity: "Category" | "Product" | "Variant",
  id: string
): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("catalog:manage");
    const ip = await getRequestIp();
    const now = new Date();

    if (entity === "Category") {
      await prisma.$transaction(async (tx) => {
        const existing = await tx.category.findFirst({
          where: { id, isActive: true, deletedAt: null },
        });
        if (!existing) throw new BusinessRuleError("Category not found.");

        const activeProducts = await tx.product.findMany({
          where: { categoryId: id, isActive: true, deletedAt: null },
          select: { id: true },
        });
        const productIds = activeProducts.map((p) => p.id);
        const activeVariants = await tx.variant.findMany({
          where: { productId: { in: productIds }, isActive: true, deletedAt: null },
          select: { id: true },
        });
        await assertNoStockOnHand(tx, activeVariants.map((v) => v.id));

        await tx.category.update({
          where: { id },
          data: { isActive: false, deletedAt: now },
        });

        let archivedProducts = 0;
        let archivedVariants = 0;

        if (productIds.length > 0) {
          const prodRes = await tx.product.updateMany({
            where: { id: { in: productIds } },
            data: { isActive: false, deletedAt: now },
          });
          archivedProducts = prodRes.count;

          const varRes = await tx.variant.updateMany({
            where: { productId: { in: productIds }, isActive: true, deletedAt: null },
            data: { isActive: false, deletedAt: now },
          });
          archivedVariants = varRes.count;
        }

        await tx.auditLog.create({
          data: {
            userId: session.user.id,
            action: "CATEGORY_ARCHIVED",
            entity: "Category",
            entityId: id,
            before: { name: existing.name, isActive: true },
            after: {
              name: existing.name,
              isActive: false,
              deletedAt: now.toISOString(),
              cascadedProducts: archivedProducts,
              cascadedVariants: archivedVariants,
            },
            ip,
          },
        });
      });
    } else if (entity === "Product") {
      await prisma.$transaction(async (tx) => {
        const existing = await tx.product.findFirst({
          where: { id, isActive: true, deletedAt: null },
        });
        if (!existing) throw new BusinessRuleError("Product not found.");

        const activeVariants = await tx.variant.findMany({
          where: { productId: id, isActive: true, deletedAt: null },
          select: { id: true },
        });
        await assertNoStockOnHand(tx, activeVariants.map((v) => v.id));

        await tx.product.update({
          where: { id },
          data: { isActive: false, deletedAt: now },
        });

        const varRes = await tx.variant.updateMany({
          where: { productId: id, isActive: true, deletedAt: null },
          data: { isActive: false, deletedAt: now },
        });

        await tx.auditLog.create({
          data: {
            userId: session.user.id,
            action: "PRODUCT_ARCHIVED",
            entity: "Product",
            entityId: id,
            before: { code: existing.code, name: existing.name, isActive: true },
            after: {
              code: existing.code,
              name: existing.name,
              isActive: false,
              deletedAt: now.toISOString(),
              cascadedVariants: varRes.count,
            },
            ip,
          },
        });
      });
    } else {
      await prisma.$transaction(async (tx) => {
        const existing = await tx.variant.findFirst({
          where: { id, isActive: true, deletedAt: null },
        });
        if (!existing) throw new BusinessRuleError("Variant not found.");
        await assertNoStockOnHand(tx, [id]);

        await tx.variant.update({
          where: { id },
          data: { isActive: false, deletedAt: now },
        });
        await tx.auditLog.create({
          data: {
            userId: session.user.id,
            action: "VARIANT_ARCHIVED",
            entity: "Variant",
            entityId: id,
            before: { sku: existing.sku, isActive: true },
            after: { sku: existing.sku, isActive: false, deletedAt: now.toISOString() },
            ip,
          },
        });
      });
    }

    revalidateCatalog("/dashboard");
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, `Failed to archive ${entity.toLowerCase()}.`);
  }
}

/**
 * Cascading restore (N7 fix): restoring a Category restores its archived Products and Variants;
 * restoring a Product verifies its parent Category is active and restores its archived Variants.
 */
export async function restoreCatalogEntityAction(
  entity: "Category" | "Product" | "Variant",
  id: string
): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("catalog:manage");
    const ip = await getRequestIp();

    if (entity === "Category") {
      const existing = await prisma.category.findUnique({ where: { id } });
      if (!existing || existing.isActive) {
        return { ok: false, error: "Archived category not found." };
      }

      const childArchivedFilter = existing.deletedAt
        ? { deletedAt: existing.deletedAt }
        : { isActive: false, deletedAt: null };

      await prisma.$transaction(async (tx) => {
        await tx.category.update({
          where: { id },
          data: { isActive: true, deletedAt: null },
        });

        const archivedProducts = await tx.product.findMany({
          where: { categoryId: id, ...childArchivedFilter },
          select: { id: true },
        });
        const productIds = archivedProducts.map((p) => p.id);

        let restoredProducts = 0;
        let restoredVariants = 0;

        if (productIds.length > 0) {
          const prodRes = await tx.product.updateMany({
            where: { id: { in: productIds } },
            data: { isActive: true, deletedAt: null },
          });
          restoredProducts = prodRes.count;

          const varRes = await tx.variant.updateMany({
            where: {
              productId: { in: productIds },
              ...childArchivedFilter,
            },
            data: { isActive: true, deletedAt: null },
          });
          restoredVariants = varRes.count;
        }

        await tx.auditLog.create({
          data: {
            userId: session.user.id,
            action: "CATEGORY_RESTORED",
            entity: "Category",
            entityId: id,
            before: { isActive: false },
            after: {
              name: existing.name,
              isActive: true,
              restoredProducts,
              restoredVariants,
            },
            ip,
          },
        });
      });
    } else if (entity === "Product") {
      const existing = await prisma.product.findUnique({
        where: { id },
        include: { category: true },
      });
      if (!existing || existing.isActive) {
        return { ok: false, error: "Archived product not found." };
      }
      if (!existing.category.isActive || existing.category.deletedAt !== null) {
        return { ok: false, error: "Restore the parent category first before restoring this product." };
      }

      const varFilter = existing.deletedAt
        ? { deletedAt: existing.deletedAt }
        : { isActive: false, deletedAt: null };

      await prisma.$transaction(async (tx) => {
        await tx.product.update({
          where: { id },
          data: { isActive: true, deletedAt: null },
        });

        const varRes = await tx.variant.updateMany({
          where: {
            productId: id,
            ...varFilter,
          },
          data: { isActive: true, deletedAt: null },
        });

        await tx.auditLog.create({
          data: {
            userId: session.user.id,
            action: "PRODUCT_RESTORED",
            entity: "Product",
            entityId: id,
            before: { isActive: false },
            after: {
              code: existing.code,
              name: existing.name,
              isActive: true,
              restoredVariants: varRes.count,
            },
            ip,
          },
        });
      });
    } else {
      const existing = await prisma.variant.findUnique({
        where: { id },
        include: { product: { include: { category: true } } },
      });
      if (!existing || existing.isActive) {
        return { ok: false, error: "Archived variant not found." };
      }
      if (
        !existing.product.isActive ||
        existing.product.deletedAt !== null ||
        !existing.product.category.isActive ||
        existing.product.category.deletedAt !== null
      ) {
        return { ok: false, error: "Restore the parent category and product first." };
      }

      await prisma.$transaction(async (tx) => {
        await tx.variant.update({
          where: { id },
          data: { isActive: true, deletedAt: null },
        });
        await tx.auditLog.create({
          data: {
            userId: session.user.id,
            action: "VARIANT_RESTORED",
            entity: "Variant",
            entityId: id,
            before: { isActive: false },
            after: { sku: existing.sku, isActive: true },
            ip,
          },
        });
      });
    }

    revalidateCatalog("/dashboard");
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, `Failed to restore ${entity.toLowerCase()}.`);
  }
}

/**
 * Permanently deletes an ARCHIVED category, product or variant (with everything under it).
 * Only allowed while nothing was ever recorded against it: stock movements, stock-in, sale,
 * return and adjustment lines all reference variants with ON DELETE RESTRICT, so the database
 * refuses the delete and the transaction rolls back. Items with history stay archived.
 */
export async function deleteArchivedCatalogEntityAction(
  entity: "Category" | "Product" | "Variant",
  id: string
): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("catalog:manage");
    const ip = await getRequestIp();
    const archived = { OR: [{ isActive: false }, { deletedAt: { not: null } }] };

    let label = "";
    let variantIds: string[] = [];
    let productIds: string[] = [];

    if (entity === "Category") {
      const c = await prisma.category.findFirst({ where: { id, ...archived }, select: { name: true } });
      if (!c) return { ok: false, error: "Archived category not found. Archive it first." };
      label = c.name;
      productIds = (await prisma.product.findMany({ where: { categoryId: id }, select: { id: true } })).map((p) => p.id);
      variantIds = (await prisma.variant.findMany({ where: { productId: { in: productIds } }, select: { id: true } })).map((v) => v.id);
    } else if (entity === "Product") {
      const p = await prisma.product.findFirst({ where: { id, ...archived }, select: { code: true, name: true } });
      if (!p) return { ok: false, error: "Archived product not found. Archive it first." };
      label = `${p.code} ${p.name}`;
      productIds = [id];
      variantIds = (await prisma.variant.findMany({ where: { productId: id }, select: { id: true } })).map((v) => v.id);
    } else {
      const v = await prisma.variant.findFirst({ where: { id, ...archived }, select: { sku: true } });
      if (!v) return { ok: false, error: "Archived variant not found. Archive it first." };
      label = v.sku;
      variantIds = [id];
    }

    // Used items can never be deleted (stock history is permanent): say so instead of failing.
    const used = await variantsWithHistory(variantIds);
    if (used.size > 0) {
      const what = entity === "Category" ? "a product in this category was" : "it was";
      return {
        ok: false,
        error: `"${label}" cannot be deleted because ${what} used in stock or entries (for example a delivery, even a cancelled one). It stays archived and hidden everywhere, which keeps your records correct.`,
      };
    }

    try {
      await prisma.$transaction(async (tx) => {
        await tx.priceHistory.deleteMany({ where: { variantId: { in: variantIds } } });
        await tx.variant.deleteMany({ where: { id: { in: variantIds } } });
        if (entity !== "Variant") await tx.product.deleteMany({ where: { id: { in: productIds } } });
        if (entity === "Category") await tx.category.delete({ where: { id } });
        await tx.auditLog.create({
          data: {
            userId: session.user.id,
            action: `${entity.toUpperCase()}_DELETED`,
            entity,
            entityId: id,
            before: { label, products: productIds.length, variants: variantIds.length },
            after: { deleted: true },
            ip,
          },
        });
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "P2003" || code === "P2014" || /foreign key|violates/i.test(String((error as Error).message))) {
        return {
          ok: false,
          error: `"${label}" cannot be deleted because it has stock or sales history. It stays archived (hidden everywhere), which keeps your records correct.`,
        };
      }
      throw error;
    }

    revalidateCatalog("/dashboard");
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, `Failed to delete ${entity.toLowerCase()}.`);
  }
}

// ---------------------------------------------------------------------------------------------
// Manager change requests
// ---------------------------------------------------------------------------------------------

/**
 * Structured Manager catalog change request (N4 & N8 fixes). Saved strictly as PENDING.
 * UPDATE_* requests also store `base` (the record's values now), so approval applies only what the
 * Manager changed and refuses if those fields changed in the meantime (src/lib/catalog/change-requests.ts).
 * Managers never see cost prices: their requests keep the current purchase price unchanged.
 */
export async function requestCatalogChangeAction(formData: FormData): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("entries:request_change");
    const canViewCost = hasPermission(session.user.role, "catalog:view_cost");
    const operation = String(formData.get("operation") ?? "").trim();

    let targetEntity: "Category" | "Product" | "Variant";
    let targetEntityId: string | null = null;
    let proposedChange: Record<string, unknown>;
    let reason: string;

    if (operation === "CREATE_CATEGORY") {
      const fieldsRes = parseCategoryFieldsFromForm(formData);
      if (!fieldsRes.ok) return { ok: false, error: fieldsRes.error };

      const parsed = createCatalogChangeRequestSchema.safeParse({
        operation: "CREATE_CATEGORY",
        name: formData.get("name"),
        description: formData.get("description") || "",
        fieldDefinitions: fieldsRes.data,
        reason: formData.get("reason"),
      });
      if (!parsed.success) return { ok: false, error: firstIssue(parsed, "Invalid request") };
      if (parsed.data.operation !== "CREATE_CATEGORY") return { ok: false, error: "Invalid request" };

      const slug = slugify(parsed.data.name);
      const duplicate = await prisma.category.findFirst({
        where: { OR: [{ name: parsed.data.name }, { slug }] },
      });
      if (duplicate) {
        return { ok: false, error: `Category "${parsed.data.name}" already exists.` };
      }

      targetEntity = "Category";
      reason = parsed.data.reason;
      proposedChange = {
        operation: "CREATE_CATEGORY",
        targetLabel: parsed.data.name,
        summary: `Create category "${parsed.data.name}" with ${parsed.data.fieldDefinitions.length} custom field(s)`,
        name: parsed.data.name,
        description: parsed.data.description || "",
        fieldDefinitions: parsed.data.fieldDefinitions,
      };
    } else if (operation === "UPDATE_CATEGORY") {
      const fieldsRes = parseCategoryFieldsFromForm(formData);
      if (!fieldsRes.ok) return { ok: false, error: fieldsRes.error };

      const categoryId = String(formData.get("categoryId") ?? "").trim();
      const existing = await prisma.category.findFirst({
        where: { id: categoryId, isActive: true, deletedAt: null },
      });
      if (!existing) {
        return { ok: false, error: "Target category does not exist or is archived." };
      }

      const parsed = createCatalogChangeRequestSchema.safeParse({
        operation: "UPDATE_CATEGORY",
        categoryId,
        name: formData.get("name"),
        description: formData.get("description") || "",
        fieldDefinitions: fieldsRes.data,
        reason: formData.get("reason"),
      });
      if (!parsed.success) return { ok: false, error: firstIssue(parsed, "Invalid request") };
      if (parsed.data.operation !== "UPDATE_CATEGORY") return { ok: false, error: "Invalid request" };

      const slug = slugify(parsed.data.name);
      const duplicate = await prisma.category.findFirst({
        where: { id: { not: categoryId }, OR: [{ name: parsed.data.name }, { slug }] },
      });
      if (duplicate) {
        return { ok: false, error: `Another category already uses "${parsed.data.name}".` };
      }

      await assertExistingVariantsSatisfyFields(prisma, existing.id, parsed.data.fieldDefinitions);

      const proposedValues = {
        name: parsed.data.name,
        description: parsed.data.description || "",
        fieldDefinitions: parsed.data.fieldDefinitions,
      };
      const base = categoryValues(existing);
      const keys = changedKeys(UPDATE_KEYS.UPDATE_CATEGORY, proposedValues, base);
      if (keys.length === 0) return { ok: false, error: "Nothing was changed." };

      targetEntity = "Category";
      targetEntityId = existing.id;
      reason = parsed.data.reason;
      proposedChange = {
        operation: "UPDATE_CATEGORY",
        targetLabel: existing.name,
        summary: `Update category "${existing.name}": ${describeChangedKeys(keys)}`,
        categoryId: existing.id,
        ...proposedValues,
        base,
      };
    } else if (operation === "CREATE_PRODUCT") {
      const parsed = createCatalogChangeRequestSchema.safeParse({
        operation: "CREATE_PRODUCT",
        categoryId: formData.get("categoryId"),
        code: formData.get("code"),
        name: formData.get("name"),
        description: formData.get("description") || "",
        reason: formData.get("reason"),
      });
      if (!parsed.success) return { ok: false, error: firstIssue(parsed, "Invalid request") };
      if (parsed.data.operation !== "CREATE_PRODUCT") return { ok: false, error: "Invalid request" };

      const category = await prisma.category.findFirst({
        where: { id: parsed.data.categoryId, isActive: true, deletedAt: null },
      });
      if (!category) {
        return { ok: false, error: "Selected category does not exist or is archived." };
      }

      const duplicate = await prisma.product.findUnique({ where: { code: parsed.data.code } });
      if (duplicate) {
        return { ok: false, error: `Product code "${parsed.data.code}" already exists.` };
      }

      targetEntity = "Product";
      reason = parsed.data.reason;
      proposedChange = {
        operation: "CREATE_PRODUCT",
        targetLabel: `${category.name} — ${parsed.data.code} ${parsed.data.name}`,
        summary: `Create product "${parsed.data.code} ${parsed.data.name}" under ${category.name}`,
        categoryId: category.id,
        code: parsed.data.code,
        name: parsed.data.name,
        description: parsed.data.description || "",
      };
    } else if (operation === "UPDATE_PRODUCT") {
      const productId = String(formData.get("productId") ?? "").trim();
      const existing = await prisma.product.findFirst({
        where: { id: productId, isActive: true, deletedAt: null },
      });
      if (!existing) {
        return { ok: false, error: "Target product does not exist or is archived." };
      }

      const parsed = createCatalogChangeRequestSchema.safeParse({
        operation: "UPDATE_PRODUCT",
        productId,
        categoryId: formData.get("categoryId") || existing.categoryId,
        code: formData.get("code"),
        name: formData.get("name"),
        description: formData.get("description") || "",
        reason: formData.get("reason"),
      });
      if (!parsed.success) return { ok: false, error: firstIssue(parsed, "Invalid request") };
      if (parsed.data.operation !== "UPDATE_PRODUCT") return { ok: false, error: "Invalid request" };

      const category = await prisma.category.findFirst({
        where: { id: parsed.data.categoryId, isActive: true, deletedAt: null },
      });
      if (!category) {
        return { ok: false, error: "Selected category does not exist or is archived." };
      }

      const duplicate = await prisma.product.findFirst({
        where: { code: parsed.data.code, id: { not: productId } },
      });
      if (duplicate) {
        return { ok: false, error: `Product code "${parsed.data.code}" is already in use.` };
      }

      await assertProductCategoryChangeAllowed(prisma, existing, category.id);

      const proposedValues = {
        categoryId: category.id,
        code: parsed.data.code,
        name: parsed.data.name,
        description: parsed.data.description || "",
      };
      const base = productValues(existing);
      const keys = changedKeys(UPDATE_KEYS.UPDATE_PRODUCT, proposedValues, base);
      if (keys.length === 0) return { ok: false, error: "Nothing was changed." };

      targetEntity = "Product";
      targetEntityId = existing.id;
      reason = parsed.data.reason;
      proposedChange = {
        operation: "UPDATE_PRODUCT",
        targetLabel: `${existing.code} ${existing.name}`,
        summary: `Update product "${existing.code} ${existing.name}": ${describeChangedKeys(keys)}`,
        productId: existing.id,
        ...proposedValues,
        base,
      };
    } else if (operation === "CREATE_VARIANT") {
      const productId = String(formData.get("productId") ?? "").trim();
      const product = await prisma.product.findFirst({
        where: { id: productId, isActive: true, deletedAt: null },
        include: { category: true },
      });
      if (!product || !product.category.isActive || product.category.deletedAt !== null) {
        return { ok: false, error: "Selected product does not exist or is archived." };
      }

      const fieldDefs = readFieldDefinitions(product.category.fieldDefinitions);
      const attrResult = extractAndValidateAttributes(fieldDefs, product.category.name, formData);
      if (!attrResult.ok) return { ok: false, error: attrResult.error };

      // A Manager may propose a purchase price if they know it; blank means "Admin fills it in".
      const purchaseInput = String(formData.get("purchasePrice") ?? "").trim();
      const parsed = createCatalogChangeRequestSchema.safeParse({
        operation: "CREATE_VARIANT",
        productId,
        sku: formData.get("sku"),
        unitsPerBox: formData.get("unitsPerBox"),
        sqftPerBox: formData.get("sqftPerBox"),
        purchasePrice: purchaseInput || "0",
        sellingPrice: formData.get("sellingPrice") ?? "",
        lowStockLevel: formData.get("lowStockLevel") || 10,
        attributes: attrResult.attributes,
        reason: formData.get("reason"),
      });
      if (!parsed.success) return { ok: false, error: firstIssue(parsed, "Invalid request") };
      if (parsed.data.operation !== "CREATE_VARIANT") return { ok: false, error: "Invalid request" };

      const duplicate = await prisma.variant.findUnique({ where: { sku: parsed.data.sku } });
      if (duplicate) {
        return { ok: false, error: `Variant SKU "${parsed.data.sku}" already exists.` };
      }

      targetEntity = "Variant";
      reason = parsed.data.reason;
      proposedChange = {
        operation: "CREATE_VARIANT",
        targetLabel: `${product.code} ${product.name} (${parsed.data.sku})`,
        summary: `Create variant "${parsed.data.sku}" under ${product.code} ${product.name}`,
        productId: product.id,
        sku: parsed.data.sku,
        unitsPerBox: parsed.data.unitsPerBox,
        sqftPerBox: parsed.data.sqftPerBox,
        purchasePrice: parsed.data.purchasePrice.toString(),
        purchasePriceProvided: purchaseInput !== "",
        sellingPrice: parsed.data.sellingPrice.toString(),
        lowStockLevel: parsed.data.lowStockLevel,
        attributes: parsed.data.attributes,
      };
    } else if (operation === "UPDATE_VARIANT") {
      const variantId = String(formData.get("variantId") ?? formData.get("entityId") ?? "").trim();
      const variant = await prisma.variant.findFirst({
        where: { id: variantId, isActive: true, deletedAt: null },
        include: { product: { include: { category: true } } },
      });
      if (!variant || !variant.product.isActive || !variant.product.category.isActive) {
        return { ok: false, error: "Target variant does not exist or is archived." };
      }

      const fieldDefs = readFieldDefinitions(variant.product.category.fieldDefinitions);
      const attrResult = extractAndValidateAttributes(fieldDefs, variant.product.category.name, formData);
      if (!attrResult.ok) return { ok: false, error: attrResult.error };
      const mergedAttributes = mergeAttributes(fieldDefs, readAttributes(variant.attributes), attrResult.attributes);

      const parsed = createCatalogChangeRequestSchema.safeParse({
        operation: "UPDATE_VARIANT",
        variantId,
        sku: nonEmptyOr(formData.get("sku"), variant.sku),
        unitsPerBox: nonEmptyOr(formData.get("unitsPerBox"), variant.unitsPerBox.toString()),
        sqftPerBox: nonEmptyOr(formData.get("sqftPerBox"), variant.sqftPerBox.toString()),
        purchasePrice: canViewCost
          ? nonEmptyOr(formData.get("purchasePrice"), variant.purchasePrice.toString())
          : variant.purchasePrice.toString(),
        sellingPrice: nonEmptyOr(formData.get("sellingPrice"), variant.sellingPrice.toString()),
        lowStockLevel: nonEmptyOr(formData.get("lowStockLevel"), variant.lowStockLevel.toString()),
        attributes: mergedAttributes,
        reason: formData.get("reason"),
      });
      if (!parsed.success) return { ok: false, error: firstIssue(parsed, "Invalid request") };
      if (parsed.data.operation !== "UPDATE_VARIANT") return { ok: false, error: "Invalid request" };

      const proposedValues = {
        sku: parsed.data.sku,
        unitsPerBox: parsed.data.unitsPerBox,
        sqftPerBox: parsed.data.sqftPerBox,
        purchasePrice: parsed.data.purchasePrice.toString(),
        sellingPrice: parsed.data.sellingPrice.toString(),
        lowStockLevel: parsed.data.lowStockLevel,
        attributes: parsed.data.attributes,
      };
      const base = variantValues(variant);
      const keys = changedKeys(UPDATE_KEYS.UPDATE_VARIANT, proposedValues, base);
      if (keys.length === 0) return { ok: false, error: "Nothing was changed." };

      targetEntity = "Variant";
      targetEntityId = variant.id;
      reason = parsed.data.reason;
      proposedChange = {
        operation: "UPDATE_VARIANT",
        targetLabel: `${variant.product.code} ${variant.product.name} (${variant.sku})`,
        summary: `Update variant ${variant.sku}: ${describeChangedKeys(keys)}`,
        variantId: variant.id,
        ...proposedValues,
        base,
      };
    } else {
      return { ok: false, error: "Unsupported catalog change operation." };
    }

    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      const created = await tx.changeRequest.create({
        data: {
          entity: targetEntity,
          entityId: targetEntityId,
          requestedById: session.user.id,
          proposedChange: proposedChange as Prisma.InputJsonValue,
          reason,
          status: "PENDING",
        },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "CHANGE_REQUEST_CREATED",
          entity: "ChangeRequest",
          entityId: created.id,
          after: {
            targetEntity: created.entity,
            targetEntityId: created.entityId,
            proposedChange,
            reason: created.reason,
          } as Prisma.InputJsonValue,
          ip,
        },
      });
    });

    revalidatePath("/products");
    revalidatePath("/approvals");
    revalidatePath("/dashboard");
    revalidatePath("/audit-log");
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, "Failed to submit catalog change request.");
  }
}

const variantRequestValuesSchema = z.object({
  sku: z.string().trim().min(2, "SKU is required").transform((v) => v.toUpperCase()),
  unitsPerBox: piecesPerBoxSchema,
  sqftPerBox: sqftPerBoxSchema,
  purchasePrice: purchasePriceSchema,
  sellingPrice: sellingPriceSchema,
  lowStockLevel: z.coerce.number().nonnegative("Low stock level cannot be negative"),
});

/** Applies an approved request inside the decision transaction. Returns audit details. */
async function applyApprovedRequest(
  tx: Tx,
  request: { id: string; entity: string; entityId: string | null },
  proposed: Record<string, unknown>,
  actorId: string,
  ip: string | null
): Promise<void> {
  const requestId = request.id;
  // Requests made before `operation` existed only carried variant prices.
  const op =
    typeof proposed.operation === "string"
      ? proposed.operation
      : request.entity === "Variant" && request.entityId
        ? "UPDATE_VARIANT"
        : null;
  const base = isRecord(proposed.base) ? proposed.base : undefined;

  if (op === "CREATE_CATEGORY") {
    const name = String(proposed.name ?? "").trim();
    const slug = slugify(name);
    const fieldDefinitions = readFieldDefinitions(proposed.fieldDefinitions);
    if (!name) throw new BusinessRuleError("Invalid category name in request.");

    const dup = await tx.category.findFirst({ where: { OR: [{ name }, { slug }] } });
    if (dup) throw new BusinessRuleError(`Category "${name}" already exists.`);

    const created = await tx.category.create({
      data: {
        name,
        slug,
        description: proposed.description ? String(proposed.description) : null,
        fieldDefinitions: fieldDefinitions as unknown as Prisma.InputJsonValue,
      },
    });

    await tx.auditLog.create({
      data: {
        userId: actorId,
        action: "CATEGORY_CREATED",
        entity: "Category",
        entityId: created.id,
        after: { name: created.name, slug: created.slug, viaChangeRequest: requestId },
        ip,
      },
    });
    return;
  }

  if (op === "UPDATE_CATEGORY") {
    const categoryId = String(proposed.categoryId ?? request.entityId ?? "").trim();
    const existingCat = await tx.category.findFirst({
      where: { id: categoryId, isActive: true, deletedAt: null },
    });
    if (!existingCat) throw new BusinessRuleError("Target category is archived or inactive.");

    const proposedValues: FieldValues = {
      name: String(proposed.name ?? "").trim(),
      description: String(proposed.description ?? ""),
      fieldDefinitions: readFieldDefinitions(proposed.fieldDefinitions),
    };
    const current = categoryValues(existingCat);
    const keys = changedKeys(UPDATE_KEYS.UPDATE_CATEGORY, proposedValues, base);
    const conflicts = findConflicts(keys, current, base, proposedValues);
    if (conflicts.length > 0) throw new BusinessRuleError(describeConflicts(conflicts));

    const next = { ...current };
    for (const k of keys) next[k] = proposedValues[k];
    const name = String(next.name);
    const slug = slugify(name);
    const fieldDefinitions = next.fieldDefinitions as CategoryFieldDef[];
    if (!name) throw new BusinessRuleError("Invalid category name in request.");

    if (keys.includes("name")) {
      const dup = await tx.category.findFirst({
        where: { id: { not: categoryId }, OR: [{ name }, { slug }] },
      });
      if (dup) throw new BusinessRuleError(`Category "${name}" already exists.`);
    }

    // Re-checked at approval time: variants may have been added since the request was made
    if (keys.includes("fieldDefinitions")) {
      await assertExistingVariantsSatisfyFields(tx, categoryId, fieldDefinitions);
    }

    const updatedCat = await tx.category.update({
      where: { id: categoryId },
      data: {
        name,
        slug,
        description: String(next.description) || null,
        fieldDefinitions: fieldDefinitions as unknown as Prisma.InputJsonValue,
      },
    });

    await tx.auditLog.create({
      data: {
        userId: actorId,
        action: "CATEGORY_UPDATED",
        entity: "Category",
        entityId: categoryId,
        before: {
          name: existingCat.name,
          description: existingCat.description,
          fieldDefinitions: existingCat.fieldDefinitions as Prisma.InputJsonValue,
        },
        after: {
          name: updatedCat.name,
          description: updatedCat.description,
          fieldDefinitions: fieldDefinitions as unknown as Prisma.InputJsonValue,
          appliedFields: keys,
          viaChangeRequest: requestId,
        },
        ip,
      },
    });
    return;
  }

  if (op === "CREATE_PRODUCT") {
    const categoryId = String(proposed.categoryId ?? "").trim();
    const code = String(proposed.code ?? "").trim().toUpperCase();
    const name = String(proposed.name ?? "").trim();

    const cat = await tx.category.findFirst({
      where: { id: categoryId, isActive: true, deletedAt: null },
    });
    if (!cat) throw new BusinessRuleError("Target category is no longer active.");

    const dup = await tx.product.findUnique({ where: { code } });
    if (dup) throw new BusinessRuleError(`Product code "${code}" already exists.`);

    const created = await tx.product.create({
      data: {
        categoryId,
        code,
        name,
        description: proposed.description ? String(proposed.description) : null,
      },
    });

    await tx.auditLog.create({
      data: {
        userId: actorId,
        action: "PRODUCT_CREATED",
        entity: "Product",
        entityId: created.id,
        after: { code: created.code, name: created.name, categoryId, viaChangeRequest: requestId },
        ip,
      },
    });
    return;
  }

  if (op === "UPDATE_PRODUCT") {
    const productId = String(proposed.productId ?? request.entityId ?? "").trim();
    const existingProd = await tx.product.findFirst({
      where: { id: productId, isActive: true, deletedAt: null },
    });
    if (!existingProd) throw new BusinessRuleError("Target product is archived or inactive.");

    const proposedValues: FieldValues = {
      categoryId: String(proposed.categoryId ?? "").trim(),
      code: String(proposed.code ?? "").trim().toUpperCase(),
      name: String(proposed.name ?? "").trim(),
      description: String(proposed.description ?? ""),
    };
    const current = productValues(existingProd);
    const keys = changedKeys(UPDATE_KEYS.UPDATE_PRODUCT, proposedValues, base);
    const conflicts = findConflicts(keys, current, base, proposedValues);
    if (conflicts.length > 0) throw new BusinessRuleError(describeConflicts(conflicts));

    const next = { ...current };
    for (const k of keys) next[k] = proposedValues[k];
    const categoryId = String(next.categoryId);
    const code = String(next.code);

    if (keys.includes("categoryId")) {
      const cat = await tx.category.findFirst({
        where: { id: categoryId, isActive: true, deletedAt: null },
      });
      if (!cat) throw new BusinessRuleError("Target category is no longer active.");
      await assertProductCategoryChangeAllowed(tx, existingProd, categoryId);
    }
    if (keys.includes("code")) {
      const dup = await tx.product.findFirst({ where: { code, id: { not: productId } } });
      if (dup) throw new BusinessRuleError(`Product code "${code}" is already in use.`);
    }

    const updatedProd = await tx.product.update({
      where: { id: productId },
      data: {
        categoryId,
        code,
        name: String(next.name),
        description: String(next.description) || null,
      },
    });

    await tx.auditLog.create({
      data: {
        userId: actorId,
        action: "PRODUCT_UPDATED",
        entity: "Product",
        entityId: productId,
        before: {
          categoryId: existingProd.categoryId,
          code: existingProd.code,
          name: existingProd.name,
          description: existingProd.description,
        },
        after: {
          categoryId: updatedProd.categoryId,
          code: updatedProd.code,
          name: updatedProd.name,
          description: updatedProd.description,
          appliedFields: keys,
          viaChangeRequest: requestId,
        },
        ip,
      },
    });
    return;
  }

  if (op === "CREATE_VARIANT") {
    const productId = String(proposed.productId ?? "").trim();

    const prod = await tx.product.findFirst({
      where: { id: productId, isActive: true, deletedAt: null },
      include: { category: true },
    });
    if (!prod || !prod.category.isActive || prod.category.deletedAt !== null) {
      throw new BusinessRuleError("Target product or category is no longer active.");
    }

    const values = variantRequestValuesSchema.safeParse({
      sku: proposed.sku,
      unitsPerBox: proposed.unitsPerBox,
      sqftPerBox: proposed.sqftPerBox,
      purchasePrice: String(proposed.purchasePrice ?? "0"),
      sellingPrice: String(proposed.sellingPrice ?? ""),
      lowStockLevel: proposed.lowStockLevel ?? 10,
    });
    if (!values.success) throw new BusinessRuleError(firstIssue(values, "Invalid variant values in request."));
    const v = values.data;

    // The category's fields may have changed since the request was made: check against today's.
    const fieldDefs = readFieldDefinitions(prod.category.fieldDefinitions);
    const attributes = readAttributes(proposed.attributes);
    const problem = validateAttributes(fieldDefs, attributes, prod.category.name);
    if (problem) {
      throw new BusinessRuleError(`${problem} The category's fields changed after this request; reject it so the Manager can resubmit.`);
    }

    const dup = await tx.variant.findUnique({ where: { sku: v.sku } });
    if (dup) throw new BusinessRuleError(`Variant SKU "${v.sku}" already exists.`);

    const created = await tx.variant.create({
      data: {
        productId,
        sku: v.sku,
        baseUnit: "PIECE",
        unitsPerBox: v.unitsPerBox,
        sqftPerBox: v.sqftPerBox,
        purchasePrice: v.purchasePrice,
        sellingPrice: v.sellingPrice,
        lowStockLevel: v.lowStockLevel,
        attributes,
      },
    });

    await tx.priceHistory.create({
      data: {
        variantId: created.id,
        purchasePrice: v.purchasePrice,
        sellingPrice: v.sellingPrice,
        changedById: actorId,
      },
    });

    await tx.auditLog.create({
      data: {
        userId: actorId,
        action: "VARIANT_CREATED",
        entity: "Variant",
        entityId: created.id,
        after: {
          sku: created.sku,
          productId,
          purchasePrice: v.purchasePrice.toString(),
          sellingPrice: v.sellingPrice.toString(),
          viaChangeRequest: requestId,
        },
        ip,
      },
    });
    return;
  }

  if (op === "UPDATE_VARIANT") {
    const targetId = String(proposed.variantId ?? request.entityId ?? "").trim();
    const variant = await tx.variant.findFirst({
      where: { id: targetId, isActive: true, deletedAt: null },
      include: { product: { include: { category: true } } },
    });

    if (
      !variant ||
      !variant.product.isActive ||
      variant.product.deletedAt !== null ||
      !variant.product.category.isActive ||
      variant.product.category.deletedAt !== null
    ) {
      throw new BusinessRuleError("Target variant is archived or inactive.");
    }

    const proposedValues: FieldValues = {};
    for (const k of UPDATE_KEYS.UPDATE_VARIANT) {
      if (proposed[k] !== undefined) proposedValues[k] = proposed[k];
    }
    if (proposedValues.attributes !== undefined) proposedValues.attributes = readAttributes(proposedValues.attributes);

    const current = variantValues(variant);
    const keys = changedKeys(UPDATE_KEYS.UPDATE_VARIANT, proposedValues, base);
    const conflicts = findConflicts(keys, current, base, proposedValues);
    if (conflicts.length > 0) throw new BusinessRuleError(describeConflicts(conflicts));

    const next = { ...current };
    for (const k of keys) next[k] = proposedValues[k];
    // Legacy rows can hold a fractional pieces-per-box that current rules reject; say so plainly.
    if (!keys.includes("unitsPerBox") && !hasValidUnitsPerBox({ unitsPerBox: String(current.unitsPerBox) })) {
      throw new BusinessRuleError(
        `This variant has an invalid pieces per box (${String(current.unitsPerBox)}). Fix it on the Products page (whole number, at least 1), then approve this request.`
      );
    }

    const values = variantRequestValuesSchema.safeParse({
      sku: next.sku,
      unitsPerBox: next.unitsPerBox,
      sqftPerBox: next.sqftPerBox,
      purchasePrice: String(next.purchasePrice),
      sellingPrice: String(next.sellingPrice),
      lowStockLevel: next.lowStockLevel,
    });
    if (!values.success) throw new BusinessRuleError(firstIssue(values, "Invalid variant values in request."));
    const v = values.data;
    const unitsBlocked = await unitsPerBoxChangeBlocked(tx, variant.id, variant.unitsPerBox, v.unitsPerBox);
    if (unitsBlocked) throw new BusinessRuleError(unitsBlocked);

    const fieldDefs = readFieldDefinitions(variant.product.category.fieldDefinitions);
    const attributes = keys.includes("attributes")
      ? mergeAttributes(fieldDefs, current.attributes as Record<string, string>, next.attributes as Record<string, string>)
      : (current.attributes as Record<string, string>);
    if (keys.includes("attributes")) {
      const problem = validateAttributes(fieldDefs, attributes, variant.product.category.name);
      if (problem) {
        throw new BusinessRuleError(`${problem} The category's fields changed after this request; reject it so the Manager can resubmit.`);
      }
    }

    if (v.sku !== variant.sku) {
      const dupSku = await tx.variant.findFirst({ where: { sku: v.sku, id: { not: variant.id } } });
      if (dupSku) throw new BusinessRuleError(`Variant SKU "${v.sku}" is already in use.`);
    }

    const priceChanged = !v.purchasePrice.equals(variant.purchasePrice) || !v.sellingPrice.equals(variant.sellingPrice);

    await tx.variant.update({
      where: { id: variant.id },
      data: {
        sku: v.sku,
        unitsPerBox: v.unitsPerBox,
        sqftPerBox: v.sqftPerBox,
        lowStockLevel: v.lowStockLevel,
        attributes,
        purchasePrice: v.purchasePrice,
        sellingPrice: v.sellingPrice,
      },
    });

    if (priceChanged) {
      await tx.priceHistory.create({
        data: {
          variantId: variant.id,
          purchasePrice: v.purchasePrice,
          sellingPrice: v.sellingPrice,
          changedById: actorId,
        },
      });
    }

    await tx.auditLog.create({
      data: {
        userId: actorId,
        action: "VARIANT_UPDATED",
        entity: "Variant",
        entityId: variant.id,
        before: current as Prisma.InputJsonValue,
        after: {
          sku: v.sku,
          unitsPerBox: v.unitsPerBox,
          sqftPerBox: v.sqftPerBox,
          purchasePrice: v.purchasePrice.toString(),
          sellingPrice: v.sellingPrice.toString(),
          lowStockLevel: v.lowStockLevel,
          attributes,
          appliedFields: keys,
          viaChangeRequest: requestId,
        },
        ip,
      },
    });
    return;
  }

  throw new BusinessRuleError("Unsupported or unstructured change request cannot be auto-applied.");
}

/**
 * Race-safe atomic approval/rejection of catalog ChangeRequests inside ONE DB transaction (N3 & N4 fixes).
 */
export async function decideCatalogChangeRequestAction(
  requestId: string,
  decision: "APPROVED" | "REJECTED",
  decisionNote: string,
  /** Admin-entered purchase price per box, required when a Manager left it blank on a new variant. */
  overrides: { purchasePrice?: string } = {}
): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("entries:approve");

    const note = decisionNote.trim();
    if (decision === "REJECTED" && note.length < 3) {
      return { ok: false, error: "A written rejection reason (at least 3 characters) is mandatory." };
    }

    const ip = await getRequestIp();
    const now = new Date();

    await prisma.$transaction(async (tx) => {
      const request = await tx.changeRequest.findUnique({ where: { id: requestId } });
      if (!request) {
        throw new BusinessRuleError("Change request not found.");
      }

      // Atomic conditional claim: guarantees two simultaneous admins cannot double-approve (N3)
      const claimed = await tx.changeRequest.updateMany({
        where: { id: requestId, status: "PENDING" },
        data: {
          status: decision,
          decidedById: session.user.id,
          decidedAt: now,
          decisionNote: note || null,
        },
      });

      if (claimed.count !== 1) {
        throw new BusinessRuleError("This request has already been decided.");
      }

      if (decision === "APPROVED") {
        const proposed = { ...(isRecord(request.proposedChange) ? request.proposedChange : {}) };
        // A new variant must never be created at cost 0 just because the Manager did not know it.
        if (proposed.operation === "CREATE_VARIANT" && proposed.purchasePriceProvided === false) {
          const price = (overrides.purchasePrice ?? "").trim();
          if (!/^d+(.d{1,2})?$/.test(price) || Number(price) <= 0) {
            throw new BusinessRuleError(
              "The Manager did not give a purchase price for this new variant. Enter the purchase price per box to approve it."
            );
          }
          proposed.purchasePrice = price;
          proposed.purchasePriceProvided = true;
        }
        await applyApprovedRequest(tx, request, proposed, session.user.id, ip);
      }

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: decision === "APPROVED" ? "CHANGE_REQUEST_APPROVED" : "CHANGE_REQUEST_REJECTED",
          entity: "ChangeRequest",
          entityId: requestId,
          before: { status: "PENDING" },
          after: {
            status: decision,
            decisionNote: note || null,
            targetEntity: request.entity,
            targetEntityId: request.entityId,
          },
          ip,
        },
      });
    });

    revalidatePath("/approvals");
    revalidatePath("/products");
    revalidatePath("/stock-lookup");
    revalidatePath("/dashboard");
    revalidatePath("/audit-log");
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, "Failed to process change request decision.");
  }
}

/**
 * Manager edit & resubmit for a REJECTED ChangeRequest (A2 fix): every proposed value can be fixed,
 * including variant attributes and category custom fields. REJECTED -> PENDING in one transaction.
 * The original `base` snapshot is kept, so approval still detects changes made since the request.
 */
export async function resubmitCatalogChangeRequestAction(
  requestId: string,
  formData: FormData
): Promise<CatalogActionResult> {
  try {
    const session = await requirePermission("entries:request_change");
    const canViewCost = hasPermission(session.user.role, "catalog:view_cost");
    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      const existing = await tx.changeRequest.findUnique({ where: { id: requestId } });
      if (!existing || existing.requestedById !== session.user.id || existing.status !== "REJECTED") {
        throw new BusinessRuleError("Only your own rejected requests can be edited and resubmitted.");
      }

      const reason = String(formData.get("reason") ?? "").trim();
      if (reason.length < 3) {
        throw new BusinessRuleError("Updated reason (at least 3 characters) is required.");
      }

      const prev = isRecord(existing.proposedChange) ? existing.proposedChange : {};
      const op = String(prev.operation ?? "");
      let nextProposed: Record<string, unknown>;

      if (op === "CREATE_CATEGORY" || op === "UPDATE_CATEGORY") {
        const name = String(nonEmptyOr(formData.get("name"), String(prev.name ?? ""))).trim();
        const description = String(formData.get("description") ?? prev.description ?? "").trim();
        let fieldDefinitions: CategoryFieldDef[] = readFieldDefinitions(prev.fieldDefinitions);
        if (formData.has("fieldDefinitionsJson")) {
          const fieldsRes = parseCategoryFieldsFromForm(formData);
          if (!fieldsRes.ok) throw new BusinessRuleError(fieldsRes.error);
          fieldDefinitions = fieldsRes.data;
        }

        const payload =
          op === "CREATE_CATEGORY"
            ? { operation: "CREATE_CATEGORY" as const, name, description, fieldDefinitions, reason }
            : {
                operation: "UPDATE_CATEGORY" as const,
                categoryId: String(prev.categoryId ?? existing.entityId ?? ""),
                name,
                description,
                fieldDefinitions,
                reason,
              };

        const parsed = createCatalogChangeRequestSchema.safeParse(payload);
        if (!parsed.success) throw new BusinessRuleError(firstIssue(parsed, "Invalid category request"));
        if (parsed.data.operation !== "CREATE_CATEGORY" && parsed.data.operation !== "UPDATE_CATEGORY") {
          throw new BusinessRuleError("Invalid category request");
        }

        nextProposed = {
          ...prev,
          name: parsed.data.name,
          description: parsed.data.description || "",
          fieldDefinitions: parsed.data.fieldDefinitions,
          summary:
            op === "CREATE_CATEGORY"
              ? `Create category "${parsed.data.name}" with ${parsed.data.fieldDefinitions.length} custom field(s)`
              : `Update category "${String(prev.targetLabel ?? parsed.data.name)}" → "${parsed.data.name}"`,
        };
      } else if (op === "CREATE_PRODUCT" || op === "UPDATE_PRODUCT") {
        const categoryId = String(nonEmptyOr(formData.get("categoryId"), String(prev.categoryId ?? ""))).trim();
        const code = String(nonEmptyOr(formData.get("code"), String(prev.code ?? ""))).trim().toUpperCase();
        const name = String(nonEmptyOr(formData.get("name"), String(prev.name ?? ""))).trim();
        const description = String(formData.get("description") ?? prev.description ?? "").trim();

        const payload =
          op === "CREATE_PRODUCT"
            ? { operation: "CREATE_PRODUCT" as const, categoryId, code, name, description, reason }
            : {
                operation: "UPDATE_PRODUCT" as const,
                productId: String(prev.productId ?? existing.entityId ?? ""),
                categoryId,
                code,
                name,
                description,
                reason,
              };

        const parsed = createCatalogChangeRequestSchema.safeParse(payload);
        if (!parsed.success) throw new BusinessRuleError(firstIssue(parsed, "Invalid product request"));
        if (parsed.data.operation !== "CREATE_PRODUCT" && parsed.data.operation !== "UPDATE_PRODUCT") {
          throw new BusinessRuleError("Invalid product request");
        }

        nextProposed = {
          ...prev,
          categoryId,
          code: parsed.data.code,
          name: parsed.data.name,
          description: parsed.data.description || "",
          summary:
            op === "CREATE_PRODUCT"
              ? `Create product "${parsed.data.code} ${parsed.data.name}"`
              : `Update product → "${parsed.data.code} ${parsed.data.name}"`,
        };
      } else if (op === "CREATE_VARIANT" || op === "UPDATE_VARIANT") {
        // The category decides which attribute fields exist and which are required.
        const category =
          op === "CREATE_VARIANT"
            ? (
                await tx.product.findUnique({
                  where: { id: String(prev.productId ?? "") },
                  select: { category: { select: { name: true, fieldDefinitions: true } } },
                })
              )?.category
            : (
                await tx.variant.findUnique({
                  where: { id: String(prev.variantId ?? existing.entityId ?? "") },
                  select: { product: { select: { category: { select: { name: true, fieldDefinitions: true } } } } },
                })
              )?.product.category;
        const fieldDefs = readFieldDefinitions(category?.fieldDefinitions);
        const prevAttributes = readAttributes(prev.attributes);
        let attributes = prevAttributes;
        if (formHasAttributeFields(fieldDefs, formData)) {
          attributes = mergeAttributes(fieldDefs, prevAttributes, readAttributesFromForm(fieldDefs, formData));
          const problem = validateAttributes(fieldDefs, attributes, category?.name ?? "this category");
          if (problem) throw new BusinessRuleError(problem);
        }

        const purchaseFromForm = String(formData.get("purchasePrice") ?? "").trim();
        const purchasePrice = canViewCost && purchaseFromForm ? purchaseFromForm : String(prev.purchasePrice ?? "0");

        const common = {
          sku: String(nonEmptyOr(formData.get("sku"), String(prev.sku ?? ""))).trim().toUpperCase(),
          unitsPerBox: nonEmptyOr(formData.get("unitsPerBox"), String(prev.unitsPerBox ?? "1")),
          sqftPerBox: nonEmptyOr(formData.get("sqftPerBox"), String(prev.sqftPerBox ?? "1")),
          purchasePrice,
          sellingPrice: nonEmptyOr(formData.get("sellingPrice"), String(prev.sellingPrice ?? "")),
          lowStockLevel: nonEmptyOr(formData.get("lowStockLevel"), String(prev.lowStockLevel ?? "10")),
          attributes,
          reason,
        };

        const payload =
          op === "CREATE_VARIANT"
            ? { operation: "CREATE_VARIANT" as const, productId: String(prev.productId ?? ""), ...common }
            : {
                operation: "UPDATE_VARIANT" as const,
                variantId: String(prev.variantId ?? existing.entityId ?? ""),
                ...common,
              };

        const parsed = createCatalogChangeRequestSchema.safeParse(payload);
        if (!parsed.success) throw new BusinessRuleError(firstIssue(parsed, "Invalid variant request"));
        if (parsed.data.operation !== "CREATE_VARIANT" && parsed.data.operation !== "UPDATE_VARIANT") {
          throw new BusinessRuleError("Invalid variant request");
        }

        nextProposed = {
          ...prev,
          sku: parsed.data.sku,
          unitsPerBox: parsed.data.unitsPerBox,
          sqftPerBox: parsed.data.sqftPerBox,
          purchasePrice: parsed.data.purchasePrice.toString(),
          sellingPrice: parsed.data.sellingPrice.toString(),
          lowStockLevel: parsed.data.lowStockLevel,
          attributes: parsed.data.attributes,
          summary:
            op === "CREATE_VARIANT"
              ? `Create variant "${parsed.data.sku}"`
              : `Update variant ${parsed.data.sku} (1 Box = ${parsed.data.unitsPerBox} pcs${parsed.data.sqftPerBox > 1 ? ` / ${parsed.data.sqftPerBox} sq ft` : ""})`,
        };
      } else {
        throw new BusinessRuleError("This change request type cannot be resubmitted.");
      }

      const claimed = await tx.changeRequest.updateMany({
        where: { id: requestId, status: "REJECTED", requestedById: session.user.id },
        data: {
          status: "PENDING",
          reason,
          proposedChange: nextProposed as Prisma.InputJsonValue,
          decidedById: null,
          decidedAt: null,
          decisionNote: null,
        },
      });

      if (claimed.count !== 1) {
        throw new BusinessRuleError("This request could not be resubmitted.");
      }

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "CHANGE_REQUEST_RESUBMITTED",
          entity: "ChangeRequest",
          entityId: requestId,
          // The row's decision fields are cleared for the new review cycle, so keep the full
          // previous decision (who rejected, when, why, and what was proposed) in the audit trail.
          before: {
            status: "REJECTED",
            decidedById: existing.decidedById,
            decidedAt: existing.decidedAt ? existing.decidedAt.toISOString() : null,
            decisionNote: existing.decisionNote,
            reason: existing.reason,
            proposedChange: existing.proposedChange as Prisma.InputJsonValue,
          },
          after: { status: "PENDING", reason, proposedChange: nextProposed as Prisma.InputJsonValue },
          ip,
        },
      });
    });

    revalidatePath("/approvals");
    revalidatePath("/dashboard");
    revalidatePath("/audit-log");
    return { ok: true };
  } catch (error) {
    return handleCatalogError(error, "Failed to resubmit change request.");
  }
}

export interface BatchApproveResult {
  ok: boolean;
  approvedCount: number;
  failed: Array<{ id: string; error: string }>;
  error?: string;
  code?: "FORBIDDEN";
}

/**
 * Admin batch approval for multiple pending ChangeRequests (A3 fix).
 * Runs each approval atomically via decideCatalogChangeRequestAction.
 */
export async function batchApproveChangeRequestsAction(
  requestIds: string[],
  decisionNote = ""
): Promise<BatchApproveResult> {
  try {
    await requirePermission("entries:approve");

    const uniqueIds = Array.from(new Set(requestIds.map((id) => id.trim()).filter(Boolean))).slice(0, 50);
    if (uniqueIds.length === 0) {
      return { ok: false, approvedCount: 0, failed: [], error: "Select at least one pending request." };
    }

    let approvedCount = 0;
    const failed: Array<{ id: string; error: string }> = [];

    for (const id of uniqueIds) {
      const res = await decideCatalogChangeRequestAction(id, "APPROVED", decisionNote);
      if (res.ok) {
        approvedCount += 1;
      } else {
        failed.push({ id, error: res.error ?? "Failed to approve request." });
      }
    }

    return {
      ok: approvedCount > 0,
      approvedCount,
      failed,
      error: failed.length > 0 && approvedCount === 0 ? failed[0]?.error : undefined,
    };
  } catch (error) {
    const handled = handleCatalogError(error, "Failed to batch approve requests.");
    return {
      ok: false,
      approvedCount: 0,
      failed: [],
      error: handled.error,
      code: handled.code,
    };
  }
}
