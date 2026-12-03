"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Archive,
  Calculator,
  Eye,
  FileEdit,
  History,
  Layers,
  PackagePlus,
  Pencil,
  Plus,
  RotateCcw,
  ShieldAlert,
  Tag,
  X,
} from "lucide-react";
import {
  FieldDefinitionBuilder,
  serializeFields,
  toEditableFields,
  type CategoryFieldDef,
  type EditableCategoryField,
} from "@/components/field-definition-builder";
import {
  createCategoryAction,
  createProductAction,
  createVariantAction,
  requestCatalogChangeAction,
  restoreCatalogEntityAction,
  softDeleteCatalogEntityAction,
  updateCategoryAction,
  updateProductAction,
  updateVariantAction,
  updateVariantPricesAction,
  type CatalogActionResult,
} from "./actions";
import { formatCurrency, formatDateTime } from "@/lib/format";
import type { UnitType } from "@/lib/ledger";

/**
 * Display-only unit conversion for this browser component. Calculations that are stored or summed
 * use the Decimal versions in src/lib/ledger.ts on the server; this keeps Prisma out of the bundle.
 */
function displayFromBaseBoxes(baseBoxes: number, config: { unitsPerBox: number; sqftPerBox: number }) {
  const r4 = (v: number) => Math.round(v * 10000) / 10000;
  return {
    boxes: r4(baseBoxes),
    pieces: r4(baseBoxes * config.unitsPerBox),
    sqft: r4(baseBoxes * config.sqftPerBox),
  };
}

export interface VariantPriceHistoryRow {
  id: string;
  /** null when the viewer may not see cost prices (stripped on the server). */
  purchasePrice: number | null;
  sellingPrice: number;
  effectiveFrom: string;
  changedByName: string;
}

export interface CatalogVariantNode {
  id: string;
  sku: string;
  baseUnit: "PIECE";
  unitsPerBox: number;
  sqftPerBox: number;
  /** null when the viewer may not see cost prices (stripped on the server). */
  purchasePrice: number | null;
  sellingPrice: number;
  lowStockLevel: number;
  attributes: Record<string, string>;
  priceHistory: VariantPriceHistoryRow[];
}

export interface CatalogProductNode {
  id: string;
  categoryId: string;
  code: string;
  name: string;
  image: string | null;
  description: string | null;
  variants: CatalogVariantNode[];
}

export interface CatalogCategoryNode {
  id: string;
  name: string;
  description: string | null;
  fieldDefinitions: CategoryFieldDef[];
  products: CatalogProductNode[];
}

export interface ArchivedCatalogItem {
  entity: "Category" | "Product" | "Variant";
  id: string;
  label: string;
  deletedAt: string | null;
}

function getPriceInDisplayUnit(boxPrice: number, unit: UnitType, unitsPerBox: number, sqftPerBox: number): number {
  if (unit === "BOX") return boxPrice;
  if (unit === "PIECE") return unitsPerBox > 0 ? boxPrice / unitsPerBox : boxPrice;
  return sqftPerBox > 0 ? boxPrice / sqftPerBox : boxPrice;
}

export function CatalogClient({
  categories,
  archivedItems,
  canManage,
  canRequestChange,
  canViewCost,
  currency,
}: {
  categories: CatalogCategoryNode[];
  archivedItems: ArchivedCatalogItem[];
  canManage: boolean;
  canRequestChange: boolean;
  canViewCost: boolean;
  currency: "BDT" | "USD";
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeForm, setActiveForm] = useState<"none" | "category" | "product" | "variant">("none");
  const [showArchived, setShowArchived] = useState(false);
  const [busy, setBusy] = useState(false);

  // Display unit preference (Box / Piece / Sq Ft)
  const [displayUnit, setDisplayUnit] = useState<UnitType>("BOX");

  // Create Category custom field builder state (N5 stable keys)
  const [customFields, setCustomFields] = useState<EditableCategoryField[]>([
    { key: "thickness_mm", label: "Thickness (mm)", type: "text", required: true },
    { key: "size", label: "Size", type: "text", required: true },
  ]);

  // Create Variant state
  const [selectedProductId, setSelectedProductId] = useState<string>("");
  const [previewUnitsPerBox, setPreviewUnitsPerBox] = useState<number>(10);
  const [previewSqftPerBox, setPreviewSqftPerBox] = useState<number>(23.68);
  const [previewSellingPrice, setPreviewSellingPrice] = useState<number>(3450);

  // Edit / Manager Request modals (H1, A2)
  const [editCategory, setEditCategory] = useState<{
    category: CatalogCategoryNode;
    mode: "EDIT" | "REQUEST";
  } | null>(null);
  const [editCategoryFields, setEditCategoryFields] = useState<EditableCategoryField[]>([]);
  const [editProduct, setEditProduct] = useState<{
    product: CatalogProductNode;
    mode: "EDIT" | "REQUEST";
  } | null>(null);
  const [editVariantContext, setEditVariantContext] = useState<{
    variant: CatalogVariantNode;
    categoryName: string;
    fieldDefinitions: CategoryFieldDef[];
  } | null>(null);

  // Confirm Archive modal (N13)
  const [archiveTarget, setArchiveTarget] = useState<{
    entity: "Category" | "Product" | "Variant";
    id: string;
    label: string;
  } | null>(null);

  // Price update modal & Price history modal
  const [priceModalVariant, setPriceModalVariant] = useState<CatalogVariantNode | null>(null);
  const [editPurchasePrice, setEditPurchasePrice] = useState<string>("");
  const [editSellingPrice, setEditSellingPrice] = useState<string>("");
  const [historyModalVariant, setHistoryModalVariant] = useState<CatalogVariantNode | null>(null);

  // Manager Variant Update Request modal (N4)
  const [updateRequestContext, setUpdateRequestContext] = useState<{
    variant: CatalogVariantNode;
    productLabel: string;
    categoryName: string;
    fieldDefinitions: CategoryFieldDef[];
  } | null>(null);

  const allProducts = useMemo(
    () =>
      categories.flatMap((c) =>
        c.products.map((p) => ({
          id: p.id,
          label: `${c.name} — ${p.code} ${p.name}`,
          categoryName: c.name,
          fieldDefinitions: c.fieldDefinitions,
        }))
      ),
    [categories]
  );

  const selectedProductMeta = useMemo(
    () => allProducts.find((p) => p.id === selectedProductId) ?? null,
    [allProducts, selectedProductId]
  );

  const canShowForms = canManage || canRequestChange;

  async function runAction(
    fn: () => Promise<CatalogActionResult>,
    onSuccess: () => void,
    fallbackErr: string
  ) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fn();
      if (!res.ok) {
        if (res.code === "FORBIDDEN" && res.error?.toLowerCase().includes("disabled")) {
          router.push("/login?error=disabled");
          return;
        }
        setError(res.error ?? fallbackErr);
        return;
      }
      onSuccess();
      router.refresh();
    } catch {
      setError("Request failed. Please check your session or reload the page.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCategorySubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    formData.set("fieldDefinitionsJson", JSON.stringify(serializeFields(customFields)));

    if (canManage) {
      await runAction(
        () => createCategoryAction(formData),
        () => {
          form.reset();
          setActiveForm("none");
          setNotice("Category created with custom field definitions and logged in AuditLog.");
        },
        "Failed to create category."
      );
    } else {
      formData.set("operation", "CREATE_CATEGORY");
      await runAction(
        () => requestCatalogChangeAction(formData),
        () => {
          form.reset();
          setActiveForm("none");
          setNotice("New category request submitted as PENDING for Admin approval.");
        },
        "Failed to submit category request."
      );
    }
  }

  async function handleEditCategorySubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editCategory) return;

    const formData = new FormData(event.currentTarget);
    formData.set("fieldDefinitionsJson", JSON.stringify(serializeFields(editCategoryFields)));

    if (editCategory.mode === "EDIT") {
      await runAction(
        () => updateCategoryAction(editCategory.category.id, formData),
        () => {
          setEditCategory(null);
          setNotice("Category updated and logged in AuditLog.");
        },
        "Failed to update category."
      );
    } else {
      formData.set("operation", "UPDATE_CATEGORY");
      formData.set("categoryId", editCategory.category.id);
      await runAction(
        () => requestCatalogChangeAction(formData),
        () => {
          setEditCategory(null);
          setNotice("Category update request submitted as PENDING for Admin approval.");
        },
        "Failed to submit category update request."
      );
    }
  }

  async function handleProductCreateOrRequest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);

    if (canManage) {
      await runAction(
        () => createProductAction(fd),
        () => {
          form.reset();
          setActiveForm("none");
          setNotice("Product / design created and logged in AuditLog.");
        },
        "Failed to create product."
      );
    } else {
      fd.set("operation", "CREATE_PRODUCT");
      await runAction(
        () => requestCatalogChangeAction(fd),
        () => {
          form.reset();
          setActiveForm("none");
          setNotice("New product/design request submitted as PENDING for Admin approval.");
        },
        "Failed to submit product request."
      );
    }
  }

  async function handleVariantCreateOrRequest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);

    if (canManage) {
      await runAction(
        () => createVariantAction(fd),
        () => {
          form.reset();
          setSelectedProductId("");
          setActiveForm("none");
          setNotice("Variant created with initial PriceHistory and logged in AuditLog.");
        },
        "Failed to create variant."
      );
    } else {
      fd.set("operation", "CREATE_VARIANT");
      await runAction(
        () => requestCatalogChangeAction(fd),
        () => {
          form.reset();
          setSelectedProductId("");
          setActiveForm("none");
          setNotice("New variant request submitted as PENDING for Admin approval.");
        },
        "Failed to submit variant request."
      );
    }
  }

  async function handleEditProductSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editProduct) return;
    const fd = new FormData(event.currentTarget);

    if (editProduct.mode === "EDIT") {
      await runAction(
        () => updateProductAction(editProduct.product.id, fd),
        () => {
          setEditProduct(null);
          setNotice("Product updated and logged in AuditLog.");
        },
        "Failed to update product."
      );
    } else {
      fd.set("operation", "UPDATE_PRODUCT");
      fd.set("productId", editProduct.product.id);
      await runAction(
        () => requestCatalogChangeAction(fd),
        () => {
          setEditProduct(null);
          setNotice("Product update request submitted as PENDING for Admin approval.");
        },
        "Failed to submit product update request."
      );
    }
  }

  async function handleEditVariantSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editVariantContext) return;
    const fd = new FormData(event.currentTarget);
    await runAction(
      () => updateVariantAction(editVariantContext.variant.id, fd),
      () => {
        setEditVariantContext(null);
        setNotice("Variant updated and logged in AuditLog.");
      },
      "Failed to update variant."
    );
  }

  async function handlePriceUpdateSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!priceModalVariant) return;
    const sku = priceModalVariant.sku;
    await runAction(
      () =>
        // Sent as typed text so the server parses exact decimals (no float rounding).
        updateVariantPricesAction(priceModalVariant.id, editPurchasePrice.trim(), editSellingPrice.trim()),
      () => {
        setPriceModalVariant(null);
        setNotice(`Price updated for ${sku}, recorded in PriceHistory, and logged in AuditLog.`);
      },
      "Failed to update prices."
    );
  }

  async function handleConfirmArchive() {
    if (!archiveTarget) return;
    const { entity, id, label } = archiveTarget;
    await runAction(
      () => softDeleteCatalogEntityAction(entity, id),
      () => {
        setArchiveTarget(null);
        setNotice(`${entity} "${label}" archived and logged in AuditLog.`);
      },
      `Failed to archive ${entity.toLowerCase()}.`
    );
  }

  async function handleRestore(item: ArchivedCatalogItem) {
    await runAction(
      () => restoreCatalogEntityAction(item.entity, item.id),
      () => setNotice(`${item.entity} "${item.label}" restored (with any child items) and logged in AuditLog.`),
      `Failed to restore ${item.entity.toLowerCase()}.`
    );
  }

  async function handleUpdateRequestSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!updateRequestContext) return;
    const fd = new FormData(event.currentTarget);
    fd.set("operation", "UPDATE_VARIANT");
    fd.set("variantId", updateRequestContext.variant.id);

    await runAction(
      () => requestCatalogChangeAction(fd),
      () => {
        setUpdateRequestContext(null);
        setNotice("Variant change request submitted as PENDING for Admin approval.");
      },
      "Failed to submit change request."
    );
  }

  const unitLabel = displayUnit === "BOX" ? "Box" : displayUnit === "PIECE" ? "Piece" : "Sq Ft";

  return (
    <div className="space-y-6">
      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      {/* Top Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {canShowForms ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveForm(activeForm === "category" ? "none" : "category")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              <Layers className="h-4 w-4" />
              {canManage ? "Add Category" : "Request Category"}
            </button>
            <button
              type="button"
              onClick={() => setActiveForm(activeForm === "product" ? "none" : "product")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              <PackagePlus className="h-4 w-4" />
              {canManage ? "Add Product / Design" : "Request Design"}
            </button>
            <button
              type="button"
              onClick={() => setActiveForm(activeForm === "variant" ? "none" : "variant")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              {canManage ? "Add Variant" : "Request Variant"}
            </button>
            {canManage && archivedItems.length > 0 && (
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-medium ${
                  showArchived
                    ? "border-amber-300 bg-amber-50 text-amber-900"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <Archive className="h-4 w-4" />
                Archived ({archivedItems.length})
              </button>
            )}
          </div>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
            <Eye className="h-3.5 w-3.5" />
            View-Only Catalog (Admin manages categories, products &amp; prices)
          </span>
        )}

        {/* Unit Display Toggle */}
        <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-1">
          <span className="flex items-center gap-1 pl-2 text-xs font-medium text-slate-500">
            <Calculator className="h-3.5 w-3.5" />
            View unit:
          </span>
          {(
            [
              { value: "BOX", label: "Box" },
              { value: "PIECE", label: "Piece" },
              { value: "SQFT", label: "Sq Ft" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setDisplayUnit(opt.value)}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                displayUnit === opt.value
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Archived Items Panel (M2 / N7 Cascade Restore) */}
      {canManage && showArchived && archivedItems.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4">
          <h3 className="mb-3 text-sm font-semibold text-amber-950">Archived Catalog Items</h3>
          <div className="divide-y divide-amber-200/70 rounded-lg border border-amber-200 bg-white">
            {archivedItems.map((item) => (
              <div key={`${item.entity}-${item.id}`} className="flex items-center justify-between px-4 py-2.5 text-xs">
                <div>
                  <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                    {item.entity}
                  </span>
                  <span className="font-medium text-slate-900">{item.label}</span>
                  {item.deletedAt && (
                    <span className="ml-2 text-slate-500">Archived {formatDateTime(item.deletedAt)}</span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleRestore(item)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 font-medium text-slate-800 hover:bg-slate-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restore
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Create / Request Category Form */}
      {canShowForms && activeForm === "category" && (
        <form onSubmit={handleCategorySubmit} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              {canManage ? "New Product Category" : "Request New Category (Pending Admin Approval)"}
            </h3>
            <button type="button" onClick={() => setActiveForm("none")} className="rounded p-1 text-slate-400 hover:bg-slate-100">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Category Name *</label>
              <input name="name" required placeholder="e.g. SPC Floor, Wall Panel, Skirting" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Description</label>
              <input name="description" placeholder="Optional summary" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
          </div>

          <FieldDefinitionBuilder fields={customFields} onChange={setCustomFields} />

          {!canManage && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Reason for Request *</label>
              <input name="reason" required placeholder="Why should this category be added?" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
          )}

          <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
            {busy ? "Submitting..." : canManage ? "Save Category" : "Submit Category Request"}
          </button>
        </form>
      )}

      {/* Create / Request Product Form */}
      {canShowForms && activeForm === "product" && (
        <form onSubmit={handleProductCreateOrRequest} className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs sm:grid-cols-3">
          <div className="flex items-center justify-between sm:col-span-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {canManage ? "New Product / Design" : "Request New Product / Design (Pending Admin Approval)"}
            </h3>
            <button type="button" onClick={() => setActiveForm("none")} className="rounded p-1 text-slate-400 hover:bg-slate-100">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Category *</label>
            <select name="categoryId" required className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">Select category</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Design Code *</label>
            <input name="code" required placeholder="SPC-101" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Design Name *</label>
            <input name="name" required placeholder="Oak Grey" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div className={canManage ? "sm:col-span-2" : "sm:col-span-3"}>
            <label className="mb-1 block text-xs font-medium text-slate-700">Description</label>
            <input name="description" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          {canManage && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Image URL (optional)</label>
              <input name="image" placeholder="https://..." className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
          )}
          {!canManage && (
            <div className="sm:col-span-3">
              <label className="mb-1 block text-xs font-medium text-slate-700">Reason for Request *</label>
              <input name="reason" required placeholder="Why should this design be added?" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
          )}
          <div className="sm:col-span-3">
            <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
              {busy ? "Submitting..." : canManage ? "Save Product" : "Submit Product Request"}
            </button>
          </div>
        </form>
      )}

      {/* Create / Request Variant Form (Base Unit locked to BOX) */}
      {canShowForms && activeForm === "variant" && (
        <form onSubmit={handleVariantCreateOrRequest} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              {canManage ? "New Stockable Variant" : "Request New Variant (Pending Admin Approval)"}
            </h3>
            <button type="button" onClick={() => setActiveForm("none")} className="rounded p-1 text-slate-400 hover:bg-slate-100">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">Product / Design *</label>
              <select
                name="productId"
                required
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Select product</option>
                {allProducts.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">SKU *</label>
              <input name="sku" required placeholder="SPC-101-4MM" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Stock Counted In</label>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">
                Pieces (shown as boxes + pcs)
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Pieces per Box * (whole number)</label>
              <input
                name="unitsPerBox"
                type="number"
                step="1"
                min="1"
                required
                value={previewUnitsPerBox}
                onChange={(e) => setPreviewUnitsPerBox(Number(e.target.value) || 0)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Sq Ft per Box *</label>
              <input
                name="sqftPerBox"
                type="number"
                step="0.0001"
                min="0.0001"
                required
                value={previewSqftPerBox}
                onChange={(e) => setPreviewSqftPerBox(Number(e.target.value) || 0)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Purchase Price / Box ({currency}) {canManage ? "*" : "(optional, if known)"}
              </label>
              <input name="purchasePrice" type="number" step="0.01" min="0" required={canManage} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Selling Price / Box ({currency}) *
              </label>
              <input
                name="sellingPrice"
                type="number"
                step="0.01"
                min="0.01"
                required
                value={previewSellingPrice}
                onChange={(e) => setPreviewSellingPrice(Number(e.target.value) || 0)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Low Stock Alert (Boxes)</label>
              <input name="lowStockLevel" type="number" step="1" min="0" defaultValue="15" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
          </div>

          <div className="rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
            <strong>Conversion Preview:</strong> 1 Box = {previewUnitsPerBox} Pieces = {previewSqftPerBox} Sq Ft
            {previewSellingPrice > 0 && previewUnitsPerBox > 0 && previewSqftPerBox > 0 && (
              <span>
                {" "}• Selling Price: {formatCurrency(previewSellingPrice, currency)}/box |{" "}
                {formatCurrency(previewSellingPrice / previewUnitsPerBox, currency)}/pc |{" "}
                {formatCurrency(previewSellingPrice / previewSqftPerBox, currency)}/sq ft
              </span>
            )}
          </div>

          {selectedProductMeta && selectedProductMeta.fieldDefinitions.length > 0 && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/60 p-4">
              <p className="text-xs font-semibold text-slate-800">
                {selectedProductMeta.categoryName} Custom Attributes
              </p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {selectedProductMeta.fieldDefinitions.map((field) => (
                  <div key={field.key}>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      {field.label} {field.required ? "*" : ""}
                    </label>
                    <input
                      name={`attr_${field.key}`}
                      type={field.type === "number" ? "number" : "text"}
                      step={field.type === "number" ? "any" : undefined}
                      required={Boolean(field.required)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {!canManage && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Reason for Request *</label>
              <input name="reason" required placeholder="Why should this variant be added?" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
          )}

          <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
            {busy ? "Submitting..." : canManage ? "Save Variant" : "Submit Variant Request"}
          </button>
        </form>
      )}

      {/* Catalog Hierarchy */}
      {categories.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          No product categories found yet. {canManage ? 'Click "Add Category" to set up your SPC catalog.' : ""}
        </div>
      ) : (
        <div className="space-y-5">
          {categories.map((category) => (
            <section key={category.id} className="rounded-xl border border-slate-200 bg-white shadow-2xs">
              <div className="border-b border-slate-200 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">{category.name}</h2>
                    {category.description && <p className="text-xs text-slate-500">{category.description}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {category.fieldDefinitions.map((f) => (
                      <span key={f.key} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                        {f.label}
                        {f.required ? " *" : ""}
                      </span>
                    ))}
                    {canRequestChange && (
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setEditCategory({ category, mode: "REQUEST" });
                          setEditCategoryFields(toEditableFields(category.fieldDefinitions));
                        }}
                        className="ml-2 inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
                      >
                        <FileEdit className="h-3.5 w-3.5" />
                        Request Edit
                      </button>
                    )}
                    {canManage && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setEditCategory({ category, mode: "EDIT" });
                            setEditCategoryFields(toEditableFields(category.fieldDefinitions));
                          }}
                          className="ml-2 inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setArchiveTarget({ entity: "Category", id: category.id, label: category.name })
                          }
                          title="Archive category (soft delete)"
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-red-50 hover:text-red-700"
                        >
                          <Archive className="h-3.5 w-3.5" />
                          Archive
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {category.products.length === 0 ? (
                <p className="px-5 py-4 text-xs text-slate-500">No products under this category yet.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {category.products.map((product) => (
                    <div key={product.id} className="p-5">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {product.image && /^https?:\/\//i.test(product.image) && (
                            // eslint-disable-next-line @next/next/no-img-element -- external URL, images are unoptimized
                            <img
                              src={product.image}
                              alt={`${product.code} ${product.name}`}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="h-10 w-10 shrink-0 rounded border border-slate-200 object-cover"
                            />
                          )}
                          <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-xs font-semibold text-white">
                            {product.code}
                          </span>
                          <h3 className="text-sm font-semibold text-slate-900">{product.name}</h3>
                          {product.description && (
                            <span className="text-xs text-slate-500">— {product.description}</span>
                          )}
                        </div>
                        {canRequestChange && (
                          <button
                            type="button"
                            onClick={() => {
                              setError(null);
                              setEditProduct({ product, mode: "REQUEST" });
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900 hover:bg-amber-100"
                          >
                            <FileEdit className="h-3 w-3" />
                            Request Edit
                          </button>
                        )}
                        {canManage && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setError(null);
                                setEditProduct({ product, mode: "EDIT" });
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-50"
                            >
                              <Pencil className="h-3 w-3" />
                              Edit Design
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setArchiveTarget({
                                  entity: "Product",
                                  id: product.id,
                                  label: `${product.code} ${product.name}`,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-0.5 text-xs text-slate-500 hover:bg-red-50 hover:text-red-700"
                            >
                              <Archive className="h-3 w-3" />
                              Archive Design
                            </button>
                          </div>
                        )}
                      </div>

                      {product.variants.length === 0 ? (
                        <p className="text-xs text-slate-500">No variants configured yet.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-slate-200 text-slate-500">
                                <th className="py-2 pr-4">SKU</th>
                                <th className="py-2 pr-4">Attributes</th>
                                <th className="py-2 pr-4">Unit Conversion</th>
                                {canViewCost && <th className="py-2 pr-4">Purchase / {unitLabel}</th>}
                                <th className="py-2 pr-4">Selling / {unitLabel}</th>
                                <th className="py-2 pr-4">Low Stock ({unitLabel})</th>
                                <th className="py-2 text-right">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {product.variants.map((variant) => {
                                const purchaseInUnit =
                                  variant.purchasePrice === null
                                    ? null
                                    : getPriceInDisplayUnit(
                                        variant.purchasePrice,
                                        displayUnit,
                                        variant.unitsPerBox,
                                        variant.sqftPerBox
                                      );
                                const sellingInUnit = getPriceInDisplayUnit(
                                  variant.sellingPrice,
                                  displayUnit,
                                  variant.unitsPerBox,
                                  variant.sqftPerBox
                                );
                                const convertedThreshold = displayFromBaseBoxes(variant.lowStockLevel, {
                                  unitsPerBox: variant.unitsPerBox,
                                  sqftPerBox: variant.sqftPerBox,
                                });
                                const thresholdInUnit =
                                  displayUnit === "BOX"
                                    ? convertedThreshold.boxes
                                    : displayUnit === "PIECE"
                                      ? convertedThreshold.pieces
                                      : convertedThreshold.sqft;

                                return (
                                  <tr key={variant.id}>
                                    <td className="py-2.5 pr-4 font-mono font-semibold text-slate-900">
                                      {variant.sku}
                                    </td>
                                    <td className="py-2.5 pr-4 text-slate-600">
                                      {Object.entries(variant.attributes).length === 0
                                        ? "—"
                                        : Object.entries(variant.attributes)
                                            .map(([k, v]) => `${k}: ${v}`)
                                            .join(" • ")}
                                    </td>
                                    <td className="py-2.5 pr-4 text-slate-600">
                                      1 BOX = {variant.unitsPerBox} pcs = {variant.sqftPerBox} sq ft
                                    </td>
                                    {canViewCost && (
                                      <td className="py-2.5 pr-4 text-slate-700">
                                        {purchaseInUnit === null ? "—" : formatCurrency(purchaseInUnit, currency)}
                                      </td>
                                    )}
                                    <td className="py-2.5 pr-4 font-semibold text-slate-900">
                                      {formatCurrency(sellingInUnit, currency)}
                                    </td>
                                    <td className="py-2.5 pr-4 text-slate-600">
                                      {thresholdInUnit} {unitLabel}
                                    </td>
                                    <td className="py-2.5 text-right">
                                      <div className="inline-flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => setHistoryModalVariant(variant)}
                                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                                        >
                                          <History className="h-3 w-3" />
                                          Prices
                                        </button>

                                        {canRequestChange && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setError(null);
                                              setUpdateRequestContext({
                                                variant,
                                                productLabel: `${product.code} ${product.name}`,
                                                categoryName: category.name,
                                                fieldDefinitions: category.fieldDefinitions,
                                              });
                                            }}
                                            className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
                                          >
                                            <FileEdit className="h-3 w-3" />
                                            Request Update
                                          </button>
                                        )}

                                        {canManage && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setError(null);
                                                setEditVariantContext({
                                                  variant,
                                                  categoryName: category.name,
                                                  fieldDefinitions: category.fieldDefinitions,
                                                });
                                              }}
                                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                            >
                                              <Pencil className="h-3 w-3" />
                                              Edit
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setError(null);
                                                setPriceModalVariant(variant);
                                                setEditPurchasePrice(String(variant.purchasePrice ?? ""));
                                                setEditSellingPrice(String(variant.sellingPrice));
                                              }}
                                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                            >
                                              <Tag className="h-3 w-3" />
                                              Price
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setArchiveTarget({
                                                  entity: "Variant",
                                                  id: variant.id,
                                                  label: variant.sku,
                                                })
                                              }
                                              title="Archive variant (soft delete)"
                                              className="inline-flex items-center rounded-md border border-slate-200 p-1 text-slate-500 hover:bg-red-50 hover:text-red-700"
                                            >
                                              <Archive className="h-3.5 w-3.5" />
                                            </button>
                                          </>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      {/* Edit / Request Edit Category Modal (H1 / N5 / A2) */}
      {canShowForms && editCategory && (
        <ModalShell
          title={
            editCategory.mode === "EDIT"
              ? `Edit Category: ${editCategory.category.name}`
              : `Request Category Update: ${editCategory.category.name}`
          }
          onClose={() => setEditCategory(null)}
          maxWidth="max-w-xl"
        >
          <form onSubmit={handleEditCategorySubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Category Name *</label>
                <input name="name" required defaultValue={editCategory.category.name} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Description</label>
                <input name="description" defaultValue={editCategory.category.description ?? ""} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
            </div>
            <FieldDefinitionBuilder fields={editCategoryFields} onChange={setEditCategoryFields} />
            {editCategory.mode === "REQUEST" && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Reason *</label>
                <textarea
                  name="reason"
                  required
                  rows={2}
                  placeholder="Explain why this category change is needed..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditCategory(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
                {busy ? "Submitting..." : editCategory.mode === "EDIT" ? "Save Category" : "Submit Request"}
              </button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Edit / Request Edit Product Modal (H1 / A2) */}
      {canShowForms && editProduct && (
        <ModalShell
          title={
            editProduct.mode === "EDIT"
              ? `Edit Design: ${editProduct.product.code}`
              : `Request Design Update: ${editProduct.product.code}`
          }
          onClose={() => setEditProduct(null)}
        >
          <form onSubmit={handleEditProductSubmit} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Category *</label>
              <select name="categoryId" required defaultValue={editProduct.product.categoryId} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Design Code *</label>
                <input name="code" required defaultValue={editProduct.product.code} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Design Name *</label>
                <input name="name" required defaultValue={editProduct.product.name} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Description</label>
              <input name="description" defaultValue={editProduct.product.description ?? ""} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            {editProduct.mode === "EDIT" ? (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Image URL</label>
                <input name="image" defaultValue={editProduct.product.image ?? ""} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Reason *</label>
                <textarea
                  name="reason"
                  required
                  rows={2}
                  placeholder="Explain why this design change is needed..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditProduct(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
                {busy ? "Submitting..." : editProduct.mode === "EDIT" ? "Save Design" : "Submit Request"}
              </button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Edit Variant Modal (H1) */}
      {canManage && editVariantContext && (
        <ModalShell title={`Edit Variant: ${editVariantContext.variant.sku}`} onClose={() => setEditVariantContext(null)} maxWidth="max-w-xl">
          <form onSubmit={handleEditVariantSubmit} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">SKU *</label>
                <input name="sku" required defaultValue={editVariantContext.variant.sku} className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Low Stock Alert (Boxes)</label>
                <input name="lowStockLevel" type="number" step="1" min="0" defaultValue={editVariantContext.variant.lowStockLevel} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Pieces per Box * (whole number)</label>
                <input name="unitsPerBox" type="number" step="1" min="1" required defaultValue={editVariantContext.variant.unitsPerBox} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Sq Ft per Box *</label>
                <input name="sqftPerBox" type="number" step="0.0001" min="0.0001" required defaultValue={editVariantContext.variant.sqftPerBox} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
            </div>

            {editVariantContext.fieldDefinitions.length > 0 && (
              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <p className="text-xs font-semibold text-slate-800">
                  {editVariantContext.categoryName} Custom Attributes
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {editVariantContext.fieldDefinitions.map((field) => (
                    <div key={field.key}>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        {field.label} {field.required ? "*" : ""}
                      </label>
                      <input
                        name={`attr_${field.key}`}
                        type={field.type === "number" ? "number" : "text"}
                        step={field.type === "number" ? "any" : undefined}
                        required={Boolean(field.required)}
                        defaultValue={editVariantContext.variant.attributes[field.key] ?? ""}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditVariantContext(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
                {busy ? "Saving..." : "Save Variant"}
              </button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Confirm Archive Modal (N13) */}
      {canManage && archiveTarget && (
        <ModalShell title={`Archive ${archiveTarget.entity}`} onClose={() => setArchiveTarget(null)}>
          <p className="text-sm text-slate-600">
            Archive <strong>{archiveTarget.label}</strong>? Any child products or variants will also be
            archived. Historical ledger and audit records stay intact and can be restored from{" "}
            <strong>Archived</strong>.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => setArchiveTarget(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">
              Cancel
            </button>
            <button type="button" disabled={busy} onClick={handleConfirmArchive} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60">
              {busy ? "Archiving..." : "Confirm Archive"}
            </button>
          </div>
        </ModalShell>
      )}

      {/* Update Price Modal (Admin Only) */}
      {canManage && priceModalVariant && (
        <ModalShell
          title="Update Variant Prices"
          subtitle={`${priceModalVariant.sku} (per Box)`}
          onClose={() => setPriceModalVariant(null)}
        >
          <form onSubmit={handlePriceUpdateSubmit} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Purchase Price / Box ({currency}) *
              </label>
              <input type="number" step="0.01" min="0" required value={editPurchasePrice} onChange={(e) => setEditPurchasePrice(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Selling Price / Box ({currency}) *
              </label>
              <input type="number" step="0.01" min="0.01" required value={editSellingPrice} onChange={(e) => setEditSellingPrice(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <p className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600">
              Changes are recorded in <strong>PriceHistory</strong> with timestamp so historical sales preserve the price at the time of sale.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPriceModalVariant(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
                {busy ? "Saving..." : "Save Prices"}
              </button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Manager Structured Variant Update Request Modal (N4) */}
      {canRequestChange && updateRequestContext && (
        <ModalShell
          title="Request Variant Update"
          subtitle={`${updateRequestContext.productLabel} (${updateRequestContext.variant.sku})`}
          onClose={() => setUpdateRequestContext(null)}
          maxWidth="max-w-xl"
        >
          <form onSubmit={handleUpdateRequestSubmit} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">SKU *</label>
                <input name="sku" required defaultValue={updateRequestContext.variant.sku} className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Low Stock Alert (Boxes)</label>
                <input name="lowStockLevel" type="number" step="1" min="0" defaultValue={updateRequestContext.variant.lowStockLevel} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Pieces per Box * (whole number)</label>
                <input name="unitsPerBox" type="number" step="1" min="1" required defaultValue={updateRequestContext.variant.unitsPerBox} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Sq Ft per Box *</label>
                <input name="sqftPerBox" type="number" step="0.0001" min="0.0001" required defaultValue={updateRequestContext.variant.sqftPerBox} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              {canViewCost && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Purchase / Box ({currency}) *
                  </label>
                  <input name="purchasePrice" type="number" step="0.01" min="0" required defaultValue={updateRequestContext.variant.purchasePrice ?? ""} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Selling / Box ({currency}) *
                </label>
                <input name="sellingPrice" type="number" step="0.01" min="0.01" required defaultValue={updateRequestContext.variant.sellingPrice} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
            </div>

            {updateRequestContext.fieldDefinitions.length > 0 && (
              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <p className="text-xs font-semibold text-slate-800">
                  {updateRequestContext.categoryName} Custom Attributes
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {updateRequestContext.fieldDefinitions.map((field) => (
                    <div key={field.key}>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        {field.label} {field.required ? "*" : ""}
                      </label>
                      <input
                        name={`attr_${field.key}`}
                        type={field.type === "number" ? "number" : "text"}
                        step={field.type === "number" ? "any" : undefined}
                        required={Boolean(field.required)}
                        defaultValue={updateRequestContext.variant.attributes[field.key] ?? ""}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Reason *</label>
              <textarea
                name="reason"
                required
                rows={2}
                placeholder="Explain why this update is needed..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <p className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">
              Saves as <strong>PENDING</strong>. Values only change when the Admin approves this request.
            </p>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setUpdateRequestContext(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
                {busy ? "Submitting..." : "Submit Update Request"}
              </button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Price History Modal (All Roles Can View) */}
      {historyModalVariant && (
        <ModalShell
          title="Price History"
          subtitle={`${historyModalVariant.sku} (per Box)`}
          onClose={() => setHistoryModalVariant(null)}
          maxWidth="max-w-lg"
        >
          {historyModalVariant.priceHistory.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-500">No price history entries yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Effective From</th>
                    {canViewCost && <th className="py-2 pr-3">Purchase</th>}
                    <th className="py-2 pr-3">Selling</th>
                    <th className="py-2">Changed By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {historyModalVariant.priceHistory.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 pr-3 text-slate-600">{formatDateTime(row.effectiveFrom)}</td>
                      {canViewCost && (
                        <td className="py-2 pr-3 text-slate-700">
                          {row.purchasePrice === null ? "—" : formatCurrency(row.purchasePrice, currency)}
                        </td>
                      )}
                      <td className="py-2 pr-3 font-semibold text-slate-900">{formatCurrency(row.sellingPrice, currency)}</td>
                      <td className="py-2 text-slate-600">{row.changedByName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ModalShell>
      )}
    </div>
  );
}

function ModalShell({
  title,
  subtitle,
  onClose,
  maxWidth = "max-w-md",
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className={`w-full ${maxWidth} max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl`}>
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">{title}</h3>
            {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100" aria-label="Close modal">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
