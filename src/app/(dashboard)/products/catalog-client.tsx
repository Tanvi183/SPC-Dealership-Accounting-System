"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog, useConfirm } from "@/components/confirm-dialog";
import { useRouter } from "next/navigation";
import {
  Archive,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Boxes,
  Copy,
  Eye,
  FileEdit,
  History,
  Image as ImageIcon,
  Layers,
  Lock,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  Tag,
  Trash2,
} from "lucide-react";
import {
  createCategoryAction,
  createItemAction,
  createProductAction,
  createVariantAction,
  deleteArchivedCatalogEntityAction,
  requestCatalogChangeAction,
  restoreCatalogEntityAction,
  softDeleteCatalogEntityAction,
  updateCategoryAction,
  updateProductAction,
  updateVariantAction,
  updateVariantExtrasAction,
  updateVariantPricesAction,
  type CatalogActionResult,
} from "./actions";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { inputCls } from "@/components/entries/form-kit";
import {
  priceIn,
  type ArchivedCatalogItem,
  type CatalogCategoryNode,
  type CatalogEntity,
  type CatalogProductNode,
  type CatalogVariantNode,
  type PriceUnit,
} from "./catalog-types";
import { CategoryModal, ExtrasModal, ItemModal, HistoryModal, PriceModal, ProductModal, VariantModal, ModalShell, type SubmitFn } from "./catalog-modals";

export type {
  ArchivedCatalogItem,
  CatalogCategoryNode,
  CatalogProductNode,
  CatalogVariantNode,
  VariantPriceHistoryRow,
} from "./catalog-types";

type Currency = "BDT" | "USD";
type ModalState =
  | { kind: "category"; category?: CatalogCategoryNode }
  | { kind: "product"; product?: CatalogProductNode }
  | { kind: "variant"; product: CatalogProductNode; category: CatalogCategoryNode; variant?: CatalogVariantNode; template?: CatalogVariantNode }
  | { kind: "extras"; variant: CatalogVariantNode }
  | { kind: "price"; variant: CatalogVariantNode }
  | { kind: "history"; variant: CatalogVariantNode }
  | { kind: "archive"; entity: CatalogEntity; id: string; label: string }
  | { kind: "archived" }
  | null;

const ALL = "all";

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
  currency: Currency;
}) {
  const router = useRouter();
  const canEdit = canManage || canRequestChange;
  const request = !canManage; // Managers submit requests; the Admin changes things directly.

  const [categoryId, setCategoryId] = useState<string>(ALL);
  const [query, setQuery] = useState("");
  // The first product starts open so the page is never an empty-looking list.
  const [open, setOpen] = useState<Set<string>>(() => new Set(categories[0]?.products[0] ? [categories[0].products[0].id] : []));
  const [unit, setUnit] = useState<PriceUnit>("PIECE");
  const [modal, setModal] = useState<ModalState>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const confirm = useConfirm();
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const selectedCategory = categories.find((c) => c.id === categoryId) ?? null;
  const categoryOf = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const totalProducts = categories.reduce((a, c) => a + c.products.length, 0);

  // Products in the chosen category that match the search (code, name, SKU or any variant detail).
  const q = query.trim().toLowerCase();
  const visible = useMemo(() => {
    const pool = selectedCategory ? selectedCategory.products : categories.flatMap((c) => c.products);
    if (!q) return pool;
    return pool.filter((p) =>
      [p.code, p.name, p.description ?? "", ...p.variants.flatMap((v) => [v.sku, ...Object.values(v.attributes)])]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [categories, selectedCategory, q]);

  function toggle(id: string) {
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  /** Runs an action; on success closes the dialog, shows a notice and reloads the data. */
  function submitWith(fn: () => Promise<CatalogActionResult>, done: string): Promise<string | null> {
    return fn()
      .then((res) => {
        if (!res.ok) {
          if (res.code === "FORBIDDEN" && res.error?.toLowerCase().includes("disabled")) {
            router.push("/login?error=disabled");
            return null;
          }
          return res.error ?? "Could not save.";
        }
        setModal(null);
        setNotice(done);
        router.refresh();
        return null;
      })
      .catch(() => "Request failed. Check your connection or reload the page.");
  }

  const pendingNote = " Saved as PENDING for the Admin to approve.";

  /** "Are you sure?" before saving an edit; declining leaves the form open (resolves null). */
  const ifSure = async (what: string, run: () => Promise<string | null>): Promise<string | null> => {
    const ok = await confirm({
      title: "Save these changes?",
      text: (
        <>
          <strong>{what}</strong> will be updated right away.
        </>
      ),
      confirmText: "Yes, save changes",
      tone: "info",
    });
    return ok ? run() : null;
  };

  const submitCategory = (category?: CatalogCategoryNode): SubmitFn => (fd) => {
    if (!request) {
      return category
        ? ifSure(`Category "${category.name}"`, () => submitWith(() => updateCategoryAction(category.id, fd), `Category "${fd.get("name")}" saved.`))
        : submitWith(() => createCategoryAction(fd), `Category "${fd.get("name")}" created.`);
    }
    fd.set("operation", category ? "UPDATE_CATEGORY" : "CREATE_CATEGORY");
    if (category) fd.set("categoryId", category.id);
    return submitWith(() => requestCatalogChangeAction(fd), `Category request sent.${pendingNote}`);
  };

  // One product = one item: Admin creates/edits the product and its stock item in one form.
  const submitItem = (product?: CatalogProductNode): SubmitFn => (fd) =>
    product
      ? ifSure(`Product ${product.code}`, () =>
          submitWith(async () => {
            const first = await updateProductAction(product.id, fd);
            if (!first.ok) return first;
            return updateVariantAction(product.variants[0]!.id, fd);
          }, `Product ${fd.get("code")} saved.`)
        )
      : submitWith(() => createItemAction(fd), `Product ${fd.get("code")} created.`);

  const submitProduct = (product?: CatalogProductNode): SubmitFn => (fd) => {
    if (!request) {
      return product
        ? ifSure(`Product ${product.code}`, () => submitWith(() => updateProductAction(product.id, fd), `Product ${fd.get("code")} saved.`))
        : submitWith(() => createProductAction(fd), `Product ${fd.get("code")} created.`);
    }
    fd.set("operation", product ? "UPDATE_PRODUCT" : "CREATE_PRODUCT");
    if (product) fd.set("productId", product.id);
    return submitWith(() => requestCatalogChangeAction(fd), `Product request sent.${pendingNote}`);
  };

  const submitVariant = (product: CatalogProductNode, variant?: CatalogVariantNode): SubmitFn => (fd) => {
    if (!variant) fd.set("productId", product.id);
    if (!request) {
      return variant
        ? ifSure(`Product ${variant.sku}`, () => submitWith(() => updateVariantAction(variant.id, fd), `Product ${fd.get("sku")} saved.`))
        : submitWith(() => createVariantAction(fd), `Variant ${String(fd.get("sku")).toUpperCase()} added to ${product.code}.`);
    }
    fd.set("operation", variant ? "UPDATE_VARIANT" : "CREATE_VARIANT");
    if (variant) fd.set("variantId", variant.id);
    return submitWith(() => requestCatalogChangeAction(fd), `Product request sent.${pendingNote}`);
  };

  const submitPrice = (variant: CatalogVariantNode): SubmitFn => (fd) =>
    ifSure(`The price of ${variant.sku}`, () =>
      submitWith(
        // Sent as typed text so the server parses exact decimals.
        () => updateVariantPricesAction(variant.id, String(fd.get("purchasePrice") ?? "").trim(), String(fd.get("sellingPrice") ?? "").trim()),
        `Price of ${variant.sku} updated.`
      )
    );

  const submitExtras = (variant: CatalogVariantNode): SubmitFn => (fd) =>
    submitWith(
      () => updateVariantExtrasAction(variant.id, String(fd.get("barcode") ?? ""), String(fd.get("imageUrl") ?? "")),
      `Barcode and photo of ${variant.sku} saved.`
    );

  async function restore(item: ArchivedCatalogItem) {
    setArchiveError(null);
    const err = await submitWith(() => restoreCatalogEntityAction(item.entity, item.id), `${item.entity} "${item.label}" restored.`);
    if (err) setArchiveError(err);
  }

  async function deleteForever(item: ArchivedCatalogItem) {
    setArchiveError(null);
    const ok = await confirm({
      title: "Delete this permanently?",
      text: (
        <>
          <strong>{item.label}</strong> will be removed for good. This cannot be undone.
        </>
      ),
      confirmText: "Yes, delete it!",
      tone: "danger",
    });
    if (!ok) return;
    const err = await submitWith(() => deleteArchivedCatalogEntityAction(item.entity, item.id), `${item.entity === "Variant" ? "Item" : item.entity} "${item.label}" deleted permanently.`);
    if (err) setArchiveError(err);
  }

  return (
    <div className="space-y-5">
      <SummaryStrip categories={categories} />
      <div className="grid gap-5 lg:grid-cols-[250px_minmax(0,1fr)]">
      {/* ---------------- Categories ---------------- */}
      <aside className="space-y-3 lg:sticky lg:top-20 lg:self-start">
        <div className="rounded-xl border border-slate-200 bg-white p-2 shadow-2xs">
          <p className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Categories</p>
          <nav className="flex gap-1 overflow-x-auto lg:flex-col">
            <CategoryButton active={categoryId === ALL} label="All products" count={totalProducts} onClick={() => setCategoryId(ALL)} />
            {categories.map((c) => (
              <CategoryButton key={c.id} active={categoryId === c.id} label={c.name} count={c.products.length} onClick={() => setCategoryId(c.id)} />
            ))}
          </nav>
          {canEdit && (
            <button
              type="button"
              onClick={() => setModal({ kind: "category" })}
              className="mt-1 flex w-full items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm text-slate-600 hover:bg-slate-50"
            >
              <Plus className="h-4 w-4" /> {request ? "Request category" : "New category"}
            </button>
          )}
        </div>
        {canManage && archivedItems.length > 0 && (
          <button
            type="button"
            onClick={() => setModal({ kind: "archived" })}
            className="flex w-full items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 shadow-2xs hover:bg-slate-50"
          >
            <Archive className="h-4 w-4" /> Archived ({archivedItems.length})
          </button>
        )}
        {!canEdit && (
          <p className="flex items-center gap-1.5 px-1 text-xs text-slate-500">
            <Eye className="h-3.5 w-3.5" /> View only
          </p>
        )}
      </aside>

      {/* ---------------- Products ---------------- */}
      <section className="min-w-0 space-y-4">
        {notice && <Toast message={notice} onClose={() => setNotice(null)} />}

        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search product code, name or barcode…"
              className={`${inputCls} pl-9`}
              aria-label="Search products"
            />
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5" role="group" aria-label="Show prices per">
            {(["PIECE", "BOX"] as const).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => setUnit(u)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${unit === u ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
              >
                Price / {u === "BOX" ? "box" : "piece"}
              </button>
            ))}
          </div>
          {canEdit && categories.length > 0 && (
            <button
              type="button"
              onClick={() => setModal({ kind: "product" })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" /> {request ? "Request product" : "New product"}
            </button>
          )}
        </div>

        {/* Selected category header */}
        {selectedCategory && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
            <div className="min-w-0">
              <h2 className="font-semibold text-slate-900">{selectedCategory.name}</h2>
              <p className="text-xs text-slate-500">
                {selectedCategory.description ? `${selectedCategory.description} · ` : ""}
                Each product records:{" "}
                {selectedCategory.fieldDefinitions.length ? selectedCategory.fieldDefinitions.map((f) => f.label).join(", ") : "nothing extra"}
              </p>
            </div>
            {canEdit && (
              <div className="flex gap-1">
                <IconButton
                  icon={request ? FileEdit : Settings2}
                  label={request ? "Request category change" : "Category settings"}
                  text={request ? "Request change" : "Settings"}
                  onClick={() => setModal({ kind: "category", category: selectedCategory })}
                />
                {canManage && (
                  <IconButton
                    icon={Archive}
                    label="Archive category"
                    danger
                    onClick={() => setModal({ kind: "archive", entity: "Category", id: selectedCategory.id, label: selectedCategory.name })}
                  />
                )}
              </div>
            )}
          </div>
        )}

        {/* List */}
        {categories.length === 0 ? (
          <EmptyState
            icon={Layers}
            title="No categories yet"
            text="Start with a category such as SPC Floor, then add your products."
            action={canEdit ? { label: request ? "Request category" : "Create category", onClick: () => setModal({ kind: "category" }) } : undefined}
          />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={Package}
            title={q ? "Nothing matches your search" : "No products here yet"}
            text={q ? "Try a different code or name." : "Add the first product in this category."}
            action={!q && canEdit ? { label: request ? "Request product" : "New product", onClick: () => setModal({ kind: "product" }) } : undefined}
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
            <ul className="divide-y divide-slate-100">
              {visible.map((product) => {
                const category = categoryOf.get(product.categoryId)!;
                // A short search result opens by itself; a click still flips it.
                const autoOpen = q !== "" && visible.length <= 5;
                const isOpen = autoOpen !== open.has(product.id);
                return (
                  <li key={product.id}>
                    <ProductRow
                      product={product}
                      categoryName={categoryId === ALL ? category.name : null}
                      isOpen={isOpen}
                      unit={unit}
                      currency={currency}
                      onToggle={() => toggle(product.id)}
                    />
                    {isOpen && (
                      <div className="border-t border-slate-100 bg-slate-50/60 px-4 pb-4 pt-3 sm:pl-12">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-medium text-slate-500">
                            {product.variants.length === 1
                              ? product.description ?? "Stock item"
                              : `${product.variants.length} variants${product.description ? ` · ${product.description}` : ""}`}
                          </p>
                          {canEdit && (
                            <div className="flex flex-wrap gap-1">
                              <IconButton
                                icon={request ? FileEdit : Pencil}
                                label={request ? "Request product change" : "Edit product"}
                                text={request ? "Request change" : "Edit product"}
                                onClick={() => setModal({ kind: "product", product })}
                              />
                              {canManage && (
                                <IconButton
                                  icon={Archive}
                                  label="Archive product"
                                  danger
                                  onClick={() => setModal({ kind: "archive", entity: "Product", id: product.id, label: `${product.code} ${product.name}` })}
                                />
                              )}
                              {product.variants.length !== 1 && (
                              <button
                                type="button"
                                onClick={() => setModal({ kind: "variant", product, category })}
                                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                              >
                                <Plus className="h-3.5 w-3.5" /> {request ? "Request variant" : "Add colour / variant"}
                              </button>
                              )}
                            </div>
                          )}
                        </div>
                        <VariantTable
                          product={product}
                          category={category}
                          unit={unit}
                          currency={currency}
                          canViewCost={canViewCost}
                          canManage={canManage}
                          canRequestChange={canRequestChange}
                          onAction={setModal}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>

      {/* ---------------- Dialogs ---------------- */}
      {modal?.kind === "category" && (
        <CategoryModal category={modal.category} request={request} onSubmit={submitCategory(modal.category)} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "product" && canManage && !request && (!modal.product || modal.product.variants.length === 1) && (
        <ItemModal
          product={modal.product}
          categories={categories}
          defaultCategoryId={selectedCategory?.id}
          currency={currency}
          onSubmit={submitItem(modal.product)}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "product" && !(canManage && !request && (!modal.product || modal.product.variants.length === 1)) && (
        <ProductModal
          product={modal.product}
          categories={categories}
          defaultCategoryId={selectedCategory?.id}
          request={request}
          canManage={canManage}
          onSubmit={submitProduct(modal.product)}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "variant" && (
        <VariantModal
          product={modal.product}
          category={modal.category}
          variant={modal.variant}
          template={modal.template}
          request={request}
          canViewCost={canViewCost}
          currency={currency}
          onSubmit={submitVariant(modal.product, modal.variant)}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "extras" && canManage && <ExtrasModal variant={modal.variant} onSubmit={submitExtras(modal.variant)} onClose={() => setModal(null)} />}
      {modal?.kind === "price" && canManage && (
        <PriceModal variant={modal.variant} currency={currency} onSubmit={submitPrice(modal.variant)} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "history" && (
        <HistoryModal variant={modal.variant} canViewCost={canViewCost} currency={currency} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "archive" && canManage && (
        <ArchiveConfirm
          entity={modal.entity}
          label={modal.label}
          onConfirm={() => submitWith(() => softDeleteCatalogEntityAction(modal.entity, modal.id), `${modal.entity} "${modal.label}" archived.`)}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "archived" && canManage && (
        <ModalShell
          title="Archived items"
          subtitle="Restore brings an item back. Delete removes it for good; items used in stock or entries are kept (marked Has history) so your records stay correct."
          onClose={() => {
            setModal(null);
            setArchiveError(null);
          }}
          wide
        >
          {archiveError && <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{archiveError}</p>}
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {archivedItems.map((item) => (
              <li key={`${item.entity}-${item.id}`} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-600">{item.entity === "Variant" ? "Item" : item.entity}</span>
                  <span className="font-medium text-slate-900">{item.label}</span>
                  {item.deletedAt && <span className="ml-2 text-xs text-slate-500">{formatDateTime(item.deletedAt)}</span>}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {(
                    <>
                      <button
                        type="button"
                        onClick={() => restore(item)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Restore
                      </button>
                      {item.locked ? (
                        <span title={item.locked} className="inline-flex cursor-help items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-500">
                          <Lock className="h-3.5 w-3.5" /> Has history
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => deleteForever(item)}
                          className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Delete
                        </button>
                      )}
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </ModalShell>
      )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------

/** "Are you sure?" card for archiving; shows the server's error in the card if it is refused. */
function ArchiveConfirm({ entity, label, onConfirm, onClose }: { entity: CatalogEntity; label: string; onConfirm: () => Promise<string | null>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const extra = entity === "Category" ? " Its products are archived too." : "";
  return (
    <ConfirmDialog
      tone="danger"
      title={`Archive this ${entity.toLowerCase()}?`}
      text={
        <>
          <strong>{label}</strong> will be archived.{extra} History stays, and you can restore it from <strong>Archived</strong>.
          {error && <span className="mt-3 block rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-left text-red-800">{error}</span>}
        </>
      }
      confirmText="Yes, archive it"
      busy={busy}
      onCancel={onClose}
      onConfirm={async () => {
        setBusy(true);
        setError(null);
        try {
          setError(await onConfirm());
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

function SummaryStrip({ categories }: { categories: CatalogCategoryNode[] }) {
  const products = categories.flatMap((c) => c.products);
  const variants = products.flatMap((p) => p.variants);
  const stock = variants.reduce((a, v) => a + v.stock, 0);
  const low = variants.filter((v) => v.stock > 0 && v.stock <= v.lowStockLevel).length;
  const out = variants.filter((v) => v.stock <= 0).length;
  const sqftItems = variants.filter(usesSqft);
  const sqft = sqftItems.reduce((a, v) => a + stockSqft(v), 0);
  const items: Array<{ icon: React.ComponentType<{ className?: string }>; label: string; value: string; warn?: boolean; extra?: React.ReactNode }> = [
    { icon: Layers, label: "Categories", value: String(categories.length) },
    { icon: Package, label: "Products", value: String(products.length) },
    { icon: Boxes, label: "Total stock", value: `${stock.toLocaleString("en-US")} pcs`, extra: sqftItems.length ? <SqftBadge sqft={sqft} inline /> : undefined },
    { icon: AlertTriangle, label: "Low or out of stock", value: `${low + out} product${low + out === 1 ? "" : "s"}`, warn: low + out > 0 },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
      {items.map((i) => (
        <div key={i.label} className={`rounded-xl border px-4 py-3 shadow-2xs ${i.warn ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-white"}`}>
          <dt className={`flex items-center gap-1.5 text-xs font-medium ${i.warn ? "text-amber-700" : "text-slate-500"}`}>
            <i.icon className="h-3.5 w-3.5" /> {i.label}
          </dt>
          <dd className={`mt-1 text-xl font-semibold tabular-nums ${i.warn ? "text-amber-800" : "text-slate-900"}`}>{i.value}{i.extra}</dd>
        </div>
      ))}
    </dl>
  );
}

function CategoryButton({ active, label, count, onClick }: { active: boolean; label: string; count: number; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "true" : undefined}
      className={`flex shrink-0 items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm ${
        active ? "bg-slate-900 font-semibold text-white" : "text-slate-700 hover:bg-slate-100"
      }`}
    >
      <span className="truncate">{label}</span>
      <span className={`rounded-full px-1.5 text-xs tabular-nums ${active ? "bg-white/20" : "bg-slate-100 text-slate-500"}`}>{count}</span>
    </button>
  );
}

function IconButton({
  icon: Icon,
  label,
  text,
  danger,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  text?: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium ${
        danger ? "text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700" : "text-slate-700 hover:bg-slate-50"
      }`}
    >
      <Icon className="h-3.5 w-3.5" />
      {text}
    </button>
  );
}

function EmptyState({
  icon: Icon,
  title,
  text,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  text: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
      <Icon className="mx-auto h-8 w-8 text-slate-300" />
      <p className="mt-3 font-semibold text-slate-900">{title}</p>
      <p className="mt-1 text-sm text-slate-500">{text}</p>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" /> {action.label}
        </button>
      )}
    </div>
  );
}

/** A message that floats in the corner and goes away by itself after a few seconds. */
function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const t = setTimeout(() => closeRef.current(), 4500);
    return () => clearTimeout(t);
  }, [message]);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-4 z-[60] flex justify-center px-4">
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-auto flex max-w-md items-start gap-3 rounded-xl border border-emerald-200 bg-white px-4 py-3 text-sm text-slate-800 shadow-lg"
      >
        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">✓</span>
        <span className="flex-1">{message}</span>
        <button type="button" onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-700">
          ✕
        </button>
      </div>
    </div>
  );
}

function ProductRow({
  product,
  categoryName,
  isOpen,
  unit,
  currency,
  onToggle,
}: {
  product: CatalogProductNode;
  categoryName: string | null;
  isOpen: boolean;
  unit: PriceUnit;
  currency: Currency;
  onToggle: () => void;
}) {
  const prices = product.variants.map((v) => priceIn(unit, v.sellingPrice, v));
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const colours = product.variants.map((v) => Object.values(v.attributes)[0]).filter(Boolean);
  const stock = product.variants.reduce((a, v) => a + v.stock, 0);
  const sqftVariants = product.variants.filter(usesSqft);
  const sqft = sqftVariants.reduce((a, v) => a + stockSqft(v), 0);
  const low = product.variants.some((v) => v.stock <= v.lowStockLevel);
  const Chevron = isOpen ? ChevronDown : ChevronRight;

  return (
    <button type="button" onClick={onToggle} aria-expanded={isOpen} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50">
      <Chevron className="h-4 w-4 shrink-0 text-slate-400" />
      {product.image && /^https?:\/\//i.test(product.image) ? (
        // eslint-disable-next-line @next/next/no-img-element -- external URL, images are unoptimized
        <img src={product.image} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-10 w-10 shrink-0 rounded-lg border border-slate-200 object-cover" />
      ) : (
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400">
          <Package className="h-5 w-5" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-mono text-sm font-semibold text-slate-900">{product.code}</span>
          <span className="text-sm text-slate-700">{product.name}</span>
          {categoryName && <span className="text-xs text-slate-400">{categoryName}</span>}
        </span>
        <span className="block truncate text-xs text-slate-500">
          {product.variants.length === 0
            ? "No stock item yet"
            : product.variants.length === 1
              ? Object.values(product.variants[0]!.attributes).filter(Boolean).join(" · ") || "—"
              : `${product.variants.length} variants${colours.length ? `: ${colours.join(", ")}` : ""}`}
        </span>
      </span>
      {product.variants.length > 0 && (
        <span className="hidden shrink-0 text-right sm:block sm:w-32">
          <span className={`block text-sm font-semibold tabular-nums ${low ? "text-amber-600" : "text-slate-900"}`}>{stock.toLocaleString("en-US")} pcs</span>
          {sqftVariants.length > 0 && <SqftBadge sqft={sqft} />}
          <span className="block text-[11px] text-slate-400">in stock{low ? " · low" : ""}</span>
        </span>
      )}
      {product.variants.length > 0 && (
        <span className="w-40 shrink-0 text-right">
          <span className="block text-sm font-semibold tabular-nums text-slate-900">
            {formatCurrency(min, currency)}
            {max !== min && <> – {formatCurrency(max, currency)}</>}
          </span>
          <span className="block text-[11px] text-slate-400">per {unit === "BOX" ? "box" : "piece"}</span>
        </span>
      )}
    </button>
  );
}

function VariantTable({
  product,
  category,
  unit,
  currency,
  canViewCost,
  canManage,
  canRequestChange,
  onAction,
}: {
  product: CatalogProductNode;
  category: CatalogCategoryNode;
  unit: PriceUnit;
  currency: Currency;
  canViewCost: boolean;
  canManage: boolean;
  canRequestChange: boolean;
  onAction: (m: ModalState) => void;
}) {
  if (product.variants.length === 0) {
    return <p className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-6 text-center text-sm text-slate-500">No colours/variants yet.</p>;
  }
  const per = unit === "BOX" ? "box" : "pc";
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
            <th className="px-3 py-2 font-medium">SKU</th>
            {category.fieldDefinitions.map((f) => (
              <th key={f.key} className="px-3 py-2 font-medium">
                {f.label}
              </th>
            ))}
            <th className="px-3 py-2 text-right font-medium">In stock</th>
            <th className="px-3 py-2 text-right font-medium">Pcs / box</th>
            <th className="px-3 py-2 text-right font-medium">Selling / {per}</th>
            {canViewCost && <th className="px-3 py-2 text-right font-medium">Cost / {per}</th>}
            <th className="px-3 py-2 text-right font-medium">Alert below</th>
            <th className="px-3 py-2" aria-label="Actions" />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {product.variants.map((v) => (
            <tr key={v.id} className="hover:bg-slate-50/70">
              <td className="whitespace-nowrap px-3 py-2 font-mono text-xs font-semibold text-slate-900">
                <span className="flex items-center gap-2">
                  {v.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={v.imageUrl} alt="" className="h-8 w-8 rounded object-cover" />
                  )}
                  <span>
                    {v.sku}
                    {v.barcode && <span className="block text-[10px] font-normal text-slate-400">{v.barcode}</span>}
                  </span>
                </span>
              </td>
              {category.fieldDefinitions.map((f) => (
                <td key={f.key} className="px-3 py-2 text-slate-700">
                  {v.attributes[f.key] || <span className="text-slate-300">—</span>}
                </td>
              ))}
              <td className={`whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums ${v.stock <= 0 ? "text-red-600" : v.stock <= v.lowStockLevel ? "text-amber-600" : "text-slate-900"}`}>
                {v.stock.toLocaleString("en-US")} pcs
                {v.stock <= 0 ? (
                  <span className="ml-1.5 rounded-full bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">Out</span>
                ) : v.stock <= v.lowStockLevel ? (
                  <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Low</span>
                ) : null}
                {usesSqft(v) && <SqftBadge sqft={stockSqft(v)} />}
              </td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                {v.unitsPerBox}
                {v.sqftPerBox !== 1 && v.unitsPerBox > 0 && (
                  <span className="block text-[10px] text-slate-400">{Number((v.sqftPerBox / v.unitsPerBox).toFixed(3))} sq ft/pc</span>
                )}
              </td>
              <td className="px-3 py-2 text-right font-semibold tabular-nums text-slate-900">
                <PriceCell price={v.sellingPrice} v={v} unit={unit} currency={currency} />
              </td>
              {canViewCost && (
                <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                  {v.purchasePrice === null ? "—" : <PriceCell price={v.purchasePrice} v={v} unit={unit} currency={currency} />}
                </td>
              )}
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-600">
                {v.lowStockLevel.toLocaleString("en-US")} pcs
              </td>
              <td className="px-3 py-2">
                <div className="flex justify-end gap-1">
                  <IconButton icon={History} label="Price history" onClick={() => onAction({ kind: "history", variant: v })} />
                  {(canManage || canRequestChange) && product.variants.length !== 1 && (
                    <IconButton icon={Copy} label="Duplicate variant" onClick={() => onAction({ kind: "variant", product, category, template: v })} />
                  )}
                  {canManage && <IconButton icon={ImageIcon} label="Barcode & photo" onClick={() => onAction({ kind: "extras", variant: v })} />}
                  {canManage && <IconButton icon={Tag} label="Change price" onClick={() => onAction({ kind: "price", variant: v })} />}
                  {(canManage || canRequestChange) && !(canManage && product.variants.length === 1) && (
                    <IconButton
                      icon={canManage ? Pencil : FileEdit}
                      label={canManage ? "Edit variant" : "Request change"}
                      onClick={() => onAction({ kind: "variant", product, category, variant: v })}
                    />
                  )}
                  {canManage && product.variants.length !== 1 && (
                    <IconButton icon={Archive} label="Archive variant" danger onClick={() => onAction({ kind: "archive", entity: "Variant", id: v.id, label: v.sku })} />
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A product price: per sq ft products show their rate, with the per piece/box equivalent below. */
function PriceCell({ price, v, unit, currency }: { price: number; v: CatalogVariantNode; unit: PriceUnit; currency: Currency }) {
  if (v.priceBasis !== "SQFT") return <>{formatCurrency(priceIn(unit, price, v), currency)}</>;
  return (
    <>
      {formatCurrency(price, currency)}
      <span className="text-xs font-normal text-slate-400">/sq ft</span>
      <span className="block text-[10px] font-normal text-slate-400">
        = {formatCurrency(priceIn(unit, price, v), currency)}/{unit === "BOX" ? "box" : "pc"}
      </span>
    </>
  );
}

/** Sq ft per box of 1 means sq ft is not used for this item (the field was left blank). */
function usesSqft(v: { sqftPerBox: number; unitsPerBox: number }) {
  return v.sqftPerBox !== 1 && v.unitsPerBox > 0;
}

function stockSqft(v: { stock: number; sqftPerBox: number; unitsPerBox: number }) {
  return (v.stock * v.sqftPerBox) / v.unitsPerBox;
}

/** The stock in square feet, highlighted under the piece count. */
function SqftBadge({ sqft, inline }: { sqft: number; inline?: boolean }) {
  return (
    <span className={`${inline ? "ml-2 inline-block align-middle" : "ml-auto mt-1 block w-fit"} whitespace-nowrap rounded-md bg-indigo-50 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-indigo-700 ring-1 ring-indigo-200`}>
      {sqft.toLocaleString("en-US", { maximumFractionDigits: 2 })} sq ft
    </span>
  );
}
