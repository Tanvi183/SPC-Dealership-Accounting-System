"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Boxes,
  Eye,
  FileEdit,
  History,
  Layers,
  Package,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Tag,
} from "lucide-react";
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
import { inputCls } from "@/components/entries/form-kit";
import {
  type ArchivedCatalogItem,
  type CatalogCategoryNode,
  type CatalogEntity,
  type CatalogProductNode,
  type CatalogVariantNode,
} from "./catalog-types";
import { ArchiveModal, CategoryModal, HistoryModal, PriceModal, ProductModal, VariantModal, ModalShell, type SubmitFn } from "./catalog-modals";

export type {
  ArchivedCatalogItem,
  CatalogCategoryNode,
  CatalogProductNode,
  CatalogVariantNode,
  VariantPriceHistoryRow,
} from "./catalog-types";

type Currency = "BDT" | "USD";
type Icon = React.ComponentType<{ className?: string }>;
type ModalState =
  | { kind: "category"; category?: CatalogCategoryNode }
  | { kind: "product"; product?: CatalogProductNode }
  | { kind: "variant"; product: CatalogProductNode; category: CatalogCategoryNode; variant?: CatalogVariantNode }
  | { kind: "price"; variant: CatalogVariantNode }
  | { kind: "history"; variant: CatalogVariantNode }
  | { kind: "archive"; entity: CatalogEntity; id: string; label: string }
  | { kind: "archived" }
  | null;

const ALL = "all";
const pcs = (n: number) => `${n.toLocaleString("en-US")} pcs`;
const primaryBtn = "inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 font-semibold text-white hover:bg-indigo-700";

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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailOnMobile, setDetailOnMobile] = useState(false);
  const [modal, setModal] = useState<ModalState>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const categoryOf = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const allProducts = useMemo(() => categories.flatMap((c) => c.products), [categories]);
  const totalVariants = allProducts.reduce((a, p) => a + p.variants.length, 0);

  const q = query.trim().toLowerCase();
  const visible = useMemo(() => {
    const pool = categoryId === ALL ? allProducts : (categoryOf.get(categoryId)?.products ?? []);
    if (!q) return pool;
    return pool.filter((p) =>
      [p.code, p.name, p.description ?? "", ...p.variants.flatMap((v) => [v.sku, ...Object.values(v.attributes)])]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [allProducts, categoryOf, categoryId, q]);

  // The open product: the one picked, or the first in the list.
  const selected = visible.find((p) => p.id === selectedId) ?? visible[0] ?? null;
  const selectedCategory = selected ? (categoryOf.get(selected.categoryId) ?? null) : null;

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
        setNotice({ tone: "ok", text: done });
        router.refresh();
        return null;
      })
      .catch(() => "Request failed. Check your connection or reload the page.");
  }

  const pendingNote = " Saved as PENDING for the Admin to approve.";

  const submitCategory = (category?: CatalogCategoryNode): SubmitFn => (fd) => {
    if (!request) {
      return category
        ? submitWith(() => updateCategoryAction(category.id, fd), `Category "${fd.get("name")}" saved.`)
        : submitWith(() => createCategoryAction(fd), `Category "${fd.get("name")}" created.`);
    }
    fd.set("operation", category ? "UPDATE_CATEGORY" : "CREATE_CATEGORY");
    if (category) fd.set("categoryId", category.id);
    return submitWith(() => requestCatalogChangeAction(fd), `Category request sent.${pendingNote}`);
  };

  const submitProduct = (product?: CatalogProductNode): SubmitFn => (fd) => {
    if (!request) {
      return product
        ? submitWith(() => updateProductAction(product.id, fd), `Product ${fd.get("code")} saved.`)
        : submitWith(() => createProductAction(fd), `Product ${fd.get("code")} created. Now add its colours.`);
    }
    fd.set("operation", product ? "UPDATE_PRODUCT" : "CREATE_PRODUCT");
    if (product) fd.set("productId", product.id);
    return submitWith(() => requestCatalogChangeAction(fd), `Product request sent.${pendingNote}`);
  };

  const submitVariant = (product: CatalogProductNode, variant?: CatalogVariantNode): SubmitFn => (fd) => {
    if (!variant) fd.set("productId", product.id);
    if (!request) {
      return variant
        ? submitWith(() => updateVariantAction(variant.id, fd), `Variant ${fd.get("sku")} saved.`)
        : submitWith(() => createVariantAction(fd), `Colour ${String(fd.get("sku")).toUpperCase()} added to ${product.code}.`);
    }
    fd.set("operation", variant ? "UPDATE_VARIANT" : "CREATE_VARIANT");
    if (variant) fd.set("variantId", variant.id);
    return submitWith(() => requestCatalogChangeAction(fd), `Variant request sent.${pendingNote}`);
  };

  const submitPrice = (variant: CatalogVariantNode): SubmitFn => (fd) =>
    submitWith(
      // Sent as typed text so the server parses exact decimals.
      () => updateVariantPricesAction(variant.id, String(fd.get("purchasePrice") ?? "").trim(), String(fd.get("sellingPrice") ?? "").trim()),
      `Price of ${variant.sku} updated.`
    );

  async function restore(item: ArchivedCatalogItem) {
    const err = await submitWith(() => restoreCatalogEntityAction(item.entity, item.id), `${item.entity} "${item.label}" restored.`);
    if (err) setNotice({ tone: "error", text: err });
  }

  const activeCategory = categoryId === ALL ? null : (categoryOf.get(categoryId) ?? null);

  return (
    <div className="space-y-4">
      {notice && (
        <div
          className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm ${
            notice.tone === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {categories.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="Start with a category"
          text="Create a category such as SPC Floor, then add products (designs) and their colours."
          action={canEdit ? { label: request ? "Request category" : "Create category", onClick: () => setModal({ kind: "category" }) } : undefined}
        />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(280px,340px)_minmax(0,1fr)] xl:grid-cols-[220px_minmax(280px,340px)_minmax(0,1fr)]">
          {/* ---- 1. Categories ---- */}
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs lg:col-span-2 xl:sticky xl:top-20 xl:col-span-1">
            <PaneHeader step="1" title="Categories">
              {canEdit && (
                <button type="button" onClick={() => setModal({ kind: "category" })} className={`${primaryBtn} px-2 py-1 text-xs`} title={request ? "Request category" : "New category"}>
                  <Plus className="h-3.5 w-3.5" /> New
                </button>
              )}
            </PaneHeader>
            <nav className="flex flex-wrap gap-1 p-2 xl:flex-col" aria-label="Categories">
              <CategoryItem
                label="All products"
                count={allProducts.length}
                active={categoryId === ALL}
                onClick={() => {
                  setCategoryId(ALL);
                  setSelectedId(null);
                }}
              />
              {categories.map((c) => (
                <CategoryItem
                  key={c.id}
                  label={c.name}
                  count={c.products.length}
                  active={categoryId === c.id}
                  onClick={() => {
                    setCategoryId(c.id);
                    setSelectedId(null);
                  }}
                  onEdit={canEdit ? () => setModal({ kind: "category", category: c }) : undefined}
                  onArchive={canManage ? () => setModal({ kind: "archive", entity: "Category", id: c.id, label: c.name }) : undefined}
                  editLabel={request ? "Request category change" : "Edit category"}
                />
              ))}
            </nav>
            {activeCategory && (
              <div className="border-t border-slate-100 px-3 py-2.5">
                <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">Each colour records</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {activeCategory.fieldDefinitions.length ? (
                    activeCategory.fieldDefinitions.map((f) => (
                      <span key={f.key} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                        {f.label}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-slate-400">Nothing extra</span>
                  )}
                </div>
              </div>
            )}
            {(canManage && archivedItems.length > 0) || !canEdit ? (
              <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-3 py-2 text-xs text-slate-500">
                {canManage && archivedItems.length > 0 && (
                  <button type="button" onClick={() => setModal({ kind: "archived" })} className="inline-flex items-center gap-1 hover:text-slate-800">
                    <Archive className="h-3.5 w-3.5" /> Archived ({archivedItems.length})
                  </button>
                )}
                {!canEdit && (
                  <span className="inline-flex items-center gap-1">
                    <Eye className="h-3.5 w-3.5" /> View only
                  </span>
                )}
              </div>
            ) : null}
          </section>

          {/* ---- 2. Products ---- */}
          <section
            className={`min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs lg:sticky lg:top-20 lg:flex lg:max-h-[calc(100vh-7rem)] ${
              detailOnMobile ? "hidden" : "flex"
            }`}
          >
            <PaneHeader step="2" title={activeCategory ? activeCategory.name : "All products"}>
              {canEdit && (
                <button type="button" onClick={() => setModal({ kind: "product" })} className={`${primaryBtn} px-2 py-1 text-xs`} title={request ? "Request product" : "New product"}>
                  <Plus className="h-3.5 w-3.5" /> New
                </button>
              )}
            </PaneHeader>
            <div className="border-b border-slate-100 p-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search code, name or colour…"
                  className={`${inputCls} pl-9`}
                  aria-label="Search products"
                />
              </div>
            </div>
            {visible.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm text-slate-500">
                <Package className="mx-auto mb-2 h-7 w-7 text-slate-300" />
                {q ? "Nothing matches your search." : "No products here yet."}
                {!q && canEdit && (
                  <button type="button" onClick={() => setModal({ kind: "product" })} className={`${primaryBtn} mx-auto mt-3 flex px-3 py-1.5 text-xs`}>
                    <Plus className="h-3.5 w-3.5" /> Add product
                  </button>
                )}
              </div>
            ) : (
              <ul className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto">
                {visible.map((p) => (
                  <li key={p.id}>
                    <ProductListItem
                      product={p}
                      categoryName={categoryId === ALL ? (categoryOf.get(p.categoryId)?.name ?? "") : null}
                      active={selected?.id === p.id}
                      onClick={() => {
                        setSelectedId(p.id);
                        setDetailOnMobile(true);
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
            <p className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-400">
              {visible.length} product{visible.length === 1 ? "" : "s"} · {totalVariants} colours in total
            </p>
          </section>

          {/* ---- 3. Selected product + colours ---- */}
          <section className={`min-w-0 lg:block ${detailOnMobile ? "block" : "hidden"}`}>
            {selected && selectedCategory ? (
              <ProductDetail
                product={selected}
                category={selectedCategory}
                currency={currency}
                canEdit={canEdit}
                canManage={canManage}
                canRequestChange={canRequestChange}
                canViewCost={canViewCost}
                request={request}
                onBack={() => setDetailOnMobile(false)}
                onAction={setModal}
              />
            ) : (
              <EmptyState icon={Package} title="No product selected" text="Pick a product to see and manage its colours, prices and stock." />
            )}
          </section>
        </div>
      )}

      {modal?.kind === "archived" && canManage && (
        <ModalShell title="Archived items" subtitle="Restoring a category or product also restores what was archived with it." onClose={() => setModal(null)} wide>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {archivedItems.map((item) => (
              <li key={`${item.entity}-${item.id}`} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-600">{item.entity}</span>
                  <span className="font-medium text-slate-900">{item.label}</span>
                  {item.deletedAt && <span className="ml-2 text-xs text-slate-500">{formatDateTime(item.deletedAt)}</span>}
                </div>
                <button
                  type="button"
                  onClick={() => restore(item)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Restore
                </button>
              </li>
            ))}
          </ul>
        </ModalShell>
      )}

      {/* ---------------- Dialogs ---------------- */}
      {modal?.kind === "category" && (
        <CategoryModal category={modal.category} request={request} onSubmit={submitCategory(modal.category)} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "product" && (
        <ProductModal
          product={modal.product}
          categories={categories}
          defaultCategoryId={categoryId === ALL ? undefined : categoryId}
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
          request={request}
          canViewCost={canViewCost}
          currency={currency}
          onSubmit={submitVariant(modal.product, modal.variant)}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "price" && canManage && (
        <PriceModal variant={modal.variant} currency={currency} onSubmit={submitPrice(modal.variant)} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "history" && (
        <HistoryModal variant={modal.variant} canViewCost={canViewCost} currency={currency} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "archive" && canManage && (
        <ArchiveModal
          entity={modal.entity}
          label={modal.label}
          onConfirm={() => submitWith(() => softDeleteCatalogEntityAction(modal.entity, modal.id), `${modal.entity} "${modal.label}" archived.`)}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------

const NAMED_COLOURS: Record<string, string> = {
  white: "#f8fafc", ivory: "#f5f0e1", cream: "#efe6cf", beige: "#d8c3a0", sand: "#cdb68f", natural: "#c9a77c",
  oak: "#b88a57", maple: "#c99a62", teak: "#9a6a3a", honey: "#c8913d", brown: "#7a5232", walnut: "#5d3d26",
  chocolate: "#4a2e1d", coffee: "#5b3a29", ash: "#b9b3a8", grey: "#9ca3af", gray: "#9ca3af", silver: "#c0c4cc",
  smoke: "#8b8f96", charcoal: "#3f444b", black: "#1f2328", red: "#b91c1c", blue: "#2563eb", green: "#15803d",
  marble: "#e5e7eb", stone: "#a8a29e", slate: "#64748b", golden: "#c59b2c", gold: "#c59b2c",
};

/** A swatch colour for a variant: a known colour word in its details, else a stable tint from its name. */
function swatchFor(text: string): string {
  for (const w of text.toLowerCase().split(/[^a-z]+/)) if (NAMED_COLOURS[w]) return NAMED_COLOURS[w];
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 35% 62%)`;
}

const variantLabel = (v: CatalogVariantNode) => Object.values(v.attributes).filter(Boolean).join(" · ") || v.sku;

function Swatch({ text, size }: { text: string; size: string }) {
  return <span className={`${size} inline-block shrink-0 rounded-full border border-black/10 shadow-inner`} style={{ background: swatchFor(text) }} />;
}

function PaneHeader({ step, title, children }: { step: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5">
      <h2 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-slate-900">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[11px] font-bold text-indigo-700">{step}</span>
        <span className="truncate">{title}</span>
      </h2>
      {children}
    </div>
  );
}

function CategoryItem({
  label,
  count,
  active,
  onClick,
  onEdit,
  onArchive,
  editLabel,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
  onEdit?: () => void;
  onArchive?: () => void;
  editLabel?: string;
}) {
  return (
    <div
      className={`group flex items-center gap-1 rounded-lg pr-1 ${active ? "bg-indigo-600 text-white" : "text-slate-700 hover:bg-slate-100"}`}
    >
      <button type="button" onClick={onClick} aria-current={active ? "true" : undefined} className="flex min-w-0 flex-1 items-center justify-between gap-2 px-2.5 py-2 text-left text-sm">
        <span className={`truncate ${active ? "font-semibold" : ""}`}>{label}</span>
        <span className={`rounded-full px-1.5 text-xs tabular-nums ${active ? "bg-white/20" : "bg-slate-100 text-slate-500"}`}>{count}</span>
      </button>
      {(onEdit || onArchive) && (
        <span className={`flex gap-0.5 ${active ? "" : "xl:hidden xl:group-hover:flex"}`}>
          {onEdit && (
            <button
              type="button"
              onClick={onEdit}
              title={editLabel}
              aria-label={`${editLabel}: ${label}`}
              className={`rounded-md p-1 ${active ? "text-white/80 hover:bg-white/20 hover:text-white" : "text-slate-400 hover:bg-white hover:text-slate-700"}`}
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
          {onArchive && (
            <button
              type="button"
              onClick={onArchive}
              title="Archive category"
              aria-label={`Archive category ${label}`}
              className={`rounded-md p-1 ${active ? "text-white/80 hover:bg-white/20 hover:text-white" : "text-slate-400 hover:bg-white hover:text-red-600"}`}
            >
              <Archive className="h-3.5 w-3.5" />
            </button>
          )}
        </span>
      )}
    </div>
  );
}

function Thumb({ product, size }: { product: CatalogProductNode; size: string }) {
  return product.image && /^https?:\/\//i.test(product.image) ? (
    // eslint-disable-next-line @next/next/no-img-element -- external URL, images are unoptimized
    <img src={product.image} alt="" loading="lazy" referrerPolicy="no-referrer" className={`${size} shrink-0 rounded-lg border border-slate-200 object-cover`} />
  ) : (
    <span className={`${size} flex shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400`}>
      <Package className="h-1/2 w-1/2" />
    </span>
  );
}

function ProductListItem({
  product,
  categoryName,
  active,
  onClick,
}: {
  product: CatalogProductNode;
  categoryName: string | null;
  active: boolean;
  onClick: () => void;
}) {
  const stock = product.variants.reduce((a, v) => a + v.stock, 0);
  const low = product.variants.some((v) => v.stock <= v.lowStockLevel);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "true" : undefined}
      className={`flex w-full items-center gap-3 border-l-[3px] px-3 py-2.5 text-left ${
        active ? "border-indigo-600 bg-indigo-50/70" : "border-transparent hover:bg-slate-50"
      }`}
    >
      <Thumb product={product} size="h-10 w-10" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="font-mono text-sm font-semibold text-slate-900">{product.code}</span>
          <span className="truncate text-sm text-slate-600">{product.name}</span>
        </span>
        <span className="mt-0.5 flex items-center gap-1.5">
          {product.variants.length === 0 ? (
            <span className="text-xs text-amber-600">No colours yet</span>
          ) : (
            <>
              <span className="flex -space-x-1">
                {product.variants.slice(0, 6).map((v) => (
                  <Swatch key={v.id} text={variantLabel(v)} size="h-3.5 w-3.5" />
                ))}
              </span>
              <span className="truncate text-xs text-slate-500">
                {product.variants.length} colour{product.variants.length === 1 ? "" : "s"}
                {categoryName ? ` · ${categoryName}` : ""}
              </span>
            </>
          )}
        </span>
      </span>
      {product.variants.length > 0 && (
        <span className="shrink-0 text-right">
          <span className={`block text-xs font-semibold tabular-nums ${low ? "text-amber-600" : "text-slate-700"}`}>{pcs(stock)}</span>
          <span className="block text-[10px] text-slate-400">in stock</span>
        </span>
      )}
    </button>
  );
}

function ProductDetail({
  product,
  category,
  currency,
  canEdit,
  canManage,
  canRequestChange,
  canViewCost,
  request,
  onBack,
  onAction,
}: {
  product: CatalogProductNode;
  category: CatalogCategoryNode;
  currency: Currency;
  canEdit: boolean;
  canManage: boolean;
  canRequestChange: boolean;
  canViewCost: boolean;
  request: boolean;
  onBack: () => void;
  onAction: (m: ModalState) => void;
}) {
  const vs = product.variants;
  const stock = vs.reduce((a, v) => a + v.stock, 0);
  const lowCount = vs.filter((v) => v.stock <= v.lowStockLevel).length;
  const prices = vs.map((v) => v.sellingPrice);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const priceRange = vs.length === 0 ? "—" : lo === hi ? formatCurrency(lo, currency) : `${formatCurrency(lo, currency)} – ${formatCurrency(hi, currency)}`;
  const perBox = [...new Set(vs.map((v) => v.unitsPerBox))];
  const [firstField, ...otherFields] = category.fieldDefinitions;

  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900 lg:hidden">
        <ArrowLeft className="h-4 w-4" /> All products
      </button>

      {/* Header */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:p-5">
        <div className="flex flex-wrap items-start gap-4">
          <Thumb product={product} size="h-16 w-16" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-indigo-600">{category.name}</p>
            <h2 className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-lg font-semibold text-slate-900">
              <span className="font-mono">{product.code}</span>
              <span className="font-normal text-slate-600">{product.name}</span>
            </h2>
            {product.description && <p className="mt-1 text-sm text-slate-500">{product.description}</p>}
          </div>
          {canEdit && (
            <div className="flex gap-1.5">
              <IconButton
                icon={request ? FileEdit : Pencil}
                label={request ? "Request product change" : "Edit product"}
                text={request ? "Request change" : "Edit"}
                onClick={() => onAction({ kind: "product", product })}
              />
              {canManage && (
                <IconButton
                  icon={Archive}
                  label="Archive product"
                  danger
                  onClick={() => onAction({ kind: "archive", entity: "Product", id: product.id, label: `${product.code} ${product.name}` })}
                />
              )}
            </div>
          )}
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-4">
          <Stat icon={Palette} label="Colours" value={String(vs.length)} />
          <Stat icon={Boxes} label="In stock" value={pcs(stock)} />
          <Stat icon={Tag} label="Selling price / pc" value={priceRange} />
          {lowCount > 0 ? (
            <Stat icon={AlertTriangle} label="Low or out of stock" value={`${lowCount} colour${lowCount === 1 ? "" : "s"}`} warn />
          ) : (
            <Stat icon={Package} label="Pieces per box" value={perBox.length ? perBox.join(", ") : "—"} />
          )}
        </dl>
      </div>

      {/* Variants */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div>
            <h3 className="font-semibold text-slate-900">Colours / variants</h3>
            <p className="text-xs text-slate-500">Stock and prices are per piece. Pieces per box is for reference only.</p>
          </div>
          {canEdit && (
            <button type="button" onClick={() => onAction({ kind: "variant", product, category })} className={`${primaryBtn} px-3 py-2 text-xs`}>
              <Plus className="h-3.5 w-3.5" /> {request ? "Request colour" : "Add colour"}
            </button>
          )}
        </div>

        {vs.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <Palette className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-2 font-medium text-slate-900">No colours yet</p>
            <p className="text-sm text-slate-500">Add the first colour of {product.code} to start selling it.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-slate-50 text-xs text-slate-500">
                  <th className="px-4 py-2.5 font-medium">{firstField?.label ?? "Variant"}</th>
                  <th className="px-4 py-2.5 font-medium">SKU</th>
                  <th className="px-4 py-2.5 text-right font-medium">In stock</th>
                  <th className="px-4 py-2.5 text-right font-medium">Selling / pc</th>
                  {canViewCost && <th className="px-4 py-2.5 text-right font-medium">Cost / pc</th>}
                  {canViewCost && <th className="px-4 py-2.5 text-right font-medium">Margin</th>}
                  <th className="px-4 py-2.5 text-right font-medium">Pcs / box</th>
                  <th className="px-4 py-2.5 text-right font-medium">Alert at</th>
                  <th className="px-4 py-2.5" aria-label="Actions" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {vs.map((v) => {
                  const out = v.stock <= 0;
                  const low = !out && v.stock <= v.lowStockLevel;
                  const margin = v.purchasePrice !== null && v.sellingPrice > 0 ? ((v.sellingPrice - v.purchasePrice) / v.sellingPrice) * 100 : null;
                  const main = (firstField && v.attributes[firstField.key]) || variantLabel(v);
                  const extra = otherFields.map((f) => v.attributes[f.key]).filter(Boolean);
                  return (
                    <tr key={v.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <Swatch text={variantLabel(v)} size="h-6 w-6" />
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900">{main}</p>
                            {extra.length > 0 && <p className="text-xs text-slate-500">{extra.join(" · ")}</p>}
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-600">{v.sku}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <span className={`font-semibold tabular-nums ${out ? "text-red-600" : low ? "text-amber-600" : "text-slate-900"}`}>{pcs(v.stock)}</span>
                        {(out || low) && (
                          <span className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${out ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800"}`}>
                            {out ? "Out" : "Low"}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-slate-900">{formatCurrency(v.sellingPrice, currency)}</td>
                      {canViewCost && (
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-600">
                          {v.purchasePrice === null ? "—" : formatCurrency(v.purchasePrice, currency)}
                        </td>
                      )}
                      {canViewCost && (
                        <td className={`whitespace-nowrap px-4 py-3 text-right tabular-nums ${margin !== null && margin < 0 ? "text-red-600" : "text-emerald-700"}`}>
                          {margin === null ? "—" : `${margin.toFixed(1)}%`}
                        </td>
                      )}
                      <td className="px-4 py-3 text-right tabular-nums text-slate-600">{v.unitsPerBox}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-500">{pcs(v.lowStockLevel)}</td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          <IconButton icon={History} label="Price history" onClick={() => onAction({ kind: "history", variant: v })} />
                          {canManage && <IconButton icon={Tag} label="Change price" onClick={() => onAction({ kind: "price", variant: v })} />}
                          {(canManage || canRequestChange) && (
                            <IconButton
                              icon={canManage ? Pencil : FileEdit}
                              label={canManage ? "Edit variant" : "Request change"}
                              onClick={() => onAction({ kind: "variant", product, category, variant: v })}
                            />
                          )}
                          {canManage && (
                            <IconButton icon={Archive} label="Archive variant" danger onClick={() => onAction({ kind: "archive", entity: "Variant", id: v.id, label: v.sku })} />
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
    </div>
  );
}

function Stat({ icon: Icon, label, value, warn }: { icon: Icon; label: string; value: string; warn?: boolean }) {
  return (
    <div className={`rounded-lg border px-3 py-2.5 ${warn ? "border-amber-200 bg-amber-50" : "border-slate-100 bg-slate-50"}`}>
      <dt className={`flex items-center gap-1.5 text-[11px] font-medium ${warn ? "text-amber-700" : "text-slate-500"}`}>
        <Icon className="h-3.5 w-3.5" /> {label}
      </dt>
      <dd className={`mt-0.5 truncate text-sm font-semibold tabular-nums ${warn ? "text-amber-800" : "text-slate-900"}`}>{value}</dd>
    </div>
  );
}

function IconButton({ icon: Icon, label, text, danger, onClick }: { icon: Icon; label: string; text?: string; danger?: boolean; onClick: () => void }) {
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

function EmptyState({ icon: Icon, title, text, action }: { icon: Icon; title: string; text: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
      <Icon className="mx-auto h-9 w-9 text-slate-300" />
      <p className="mt-3 font-semibold text-slate-900">{title}</p>
      <p className="mt-1 text-sm text-slate-500">{text}</p>
      {action && (
        <button type="button" onClick={action.onClick} className={`${primaryBtn} mt-4 px-3.5 py-2 text-sm`}>
          <Plus className="h-4 w-4" /> {action.label}
        </button>
      )}
    </div>
  );
}
