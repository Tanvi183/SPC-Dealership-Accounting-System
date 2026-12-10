"use client";

import { useEffect, useState } from "react";
import { ShieldAlert, X } from "lucide-react";
import {
  FieldDefinitionBuilder,
  serializeFields,
  toEditableFields,
  type EditableCategoryField,
} from "@/components/field-definition-builder";
import { Field, inputCls } from "@/components/entries/form-kit";
import { formatCurrency, formatDateTime } from "@/lib/format";
import type { CatalogCategoryNode, CatalogEntity, CatalogProductNode, CatalogVariantNode, PriceBasis } from "./catalog-types";

type Currency = "BDT" | "USD";
/** Runs the server action; resolves to an error message, or null on success. */
export type SubmitFn = (fd: FormData) => Promise<string | null>;

// ---------------------------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------------------------

export function ModalShell({
  title,
  subtitle,
  onClose,
  wide,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  wide?: boolean;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/50 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className={`w-full ${wide ? "max-w-4xl" : "max-w-xl"} rounded-2xl border border-slate-200 bg-white shadow-xl`}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-8 py-5">
          <div>
            <h3 className="text-xl font-bold text-slate-900">{title}</h3>
            {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-8 py-6 text-[15px] [&_input]:py-2.5 [&_select]:py-2.5">{children}</div>
      </div>
    </div>
  );
}

function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{error}</span>
    </div>
  );
}

function Footer({ busy, label, onCancel, danger }: { busy: boolean; label: string; onCancel: () => void; danger?: boolean }) {
  return (
    <div className="flex justify-end gap-2 pt-1">
      <button type="button" onClick={onCancel} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
        Cancel
      </button>
      <button
        type="submit"
        disabled={busy}
        className={`rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 ${
          danger ? "bg-red-600 hover:bg-red-700" : "bg-slate-900 hover:bg-slate-800"
        }`}
      >
        {busy ? "Saving…" : label}
      </button>
    </div>
  );
}

function ReasonField({ what }: { what: string }) {
  return (
    <Field label="Reason for the Admin *" hint="Your request is saved as PENDING; nothing changes until the Admin approves it.">
      <textarea name="reason" required rows={2} placeholder={`Why is this ${what} needed?`} className={inputCls} />
    </Field>
  );
}

/** Wraps a form: keeps busy/error state local to the dialog so errors are visible inside it. */
function useSubmit(onSubmit: SubmitFn, prepare?: (fd: FormData) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function handle(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    prepare?.(fd);
    setBusy(true);
    setError(null);
    try {
      setError(await onSubmit(fd));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, handle };
}

// ---------------------------------------------------------------------------------------------
// Category
// ---------------------------------------------------------------------------------------------

export const DEFAULT_CATEGORY_FIELDS: EditableCategoryField[] = [
  { key: "colour", label: "Colour", type: "text", required: true },
  { key: "thickness_mm", label: "Thickness (mm)", type: "text", required: true },
  { key: "size", label: "Size", type: "text", required: true },
];

export function CategoryModal({
  category,
  request,
  onSubmit,
  onClose,
}: {
  category?: CatalogCategoryNode;
  request: boolean;
  onSubmit: SubmitFn;
  onClose: () => void;
}) {
  const [fields, setFields] = useState<EditableCategoryField[]>(
    category ? toEditableFields(category.fieldDefinitions) : DEFAULT_CATEGORY_FIELDS
  );
  const { busy, error, handle } = useSubmit(onSubmit, (fd) => fd.set("fieldDefinitionsJson", JSON.stringify(serializeFields(fields))));
  const title = category ? (request ? `Request change: ${category.name}` : `Edit category: ${category.name}`) : request ? "Request a new category" : "New category";

  return (
    <ModalShell title={title} subtitle="A category groups similar products, e.g. SPC Floor, Wall Panel, Skirting." onClose={onClose} wide>
      <form onSubmit={handle} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name *">
            <input name="name" required defaultValue={category?.name} placeholder="SPC Floor" className={inputCls} />
          </Field>
          <Field label="Description">
            <input name="description" defaultValue={category?.description ?? ""} placeholder="Optional" className={inputCls} />
          </Field>
        </div>
        <div>
          <p className="mb-1 text-xs font-medium text-slate-700">Details asked for each product</p>
          <p className="mb-2 text-xs text-slate-500">
            Name the detail (e.g. <strong>Colour</strong>), not its value. Values are typed when adding each product.
          </p>
          <FieldDefinitionBuilder fields={fields} onChange={setFields} />
        </div>
        {request && <ReasonField what="category change" />}
        <ErrorNote error={error} />
        <Footer busy={busy} label={request ? "Submit request" : category ? "Save category" : "Create category"} onCancel={onClose} />
      </form>
    </ModalShell>
  );
}

// ---------------------------------------------------------------------------------------------
// Product / design
// ---------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------
// Product + stock item in one form (one product = one item)
// ---------------------------------------------------------------------------------------------

export function ItemModal({
  product,
  categories,
  defaultCategoryId,
  currency,
  onSubmit,
  onClose,
}: {
  /** Editing: a product that has exactly one variant (its stock item). */
  product?: CatalogProductNode;
  categories: CatalogCategoryNode[];
  defaultCategoryId?: string;
  currency: Currency;
  onSubmit: SubmitFn;
  onClose: () => void;
}) {
  const item = product?.variants[0];
  const creating = !product;
  const { busy, error, handle } = useSubmit(onSubmit);
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? defaultCategoryId ?? "");
  const category = categories.find((c) => c.id === categoryId);
  const last = category?.products.flatMap((p) => p.variants).at(-1);
  const seed = item ?? last;
  const [attrs, setAttrs] = useState<Record<string, string>>({ ...(item?.attributes ?? {}) });
  const [code, setCode] = useState(product?.code ?? "");
  const [perBox, setPerBox] = useState<number>(seed?.unitsPerBox ?? 12);
  const [sqft, setSqft] = useState<string>(
    seed && seed.sqftPerBox !== 1 && seed.unitsPerBox > 0 ? String(Number((seed.sqftPerBox / seed.unitsPerBox).toFixed(4))) : ""
  );
  const [selling, setSelling] = useState("");
  const [basis, setBasis] = useState<PriceBasis>(item?.priceBasis ?? seed?.priceBasis ?? "PIECE");
  const sqftBox = Number(sqft) > 0 && perBox > 0 ? Number((Number(sqft) * perBox).toFixed(4)) : 0;
  // The low stock alert is in sq ft, so setting one needs the coverage (see lib/ledger lowStockUnit).
  const [lowLevel, setLowLevel] = useState<string>(String(seed?.lowStockLevel ?? 50));
  const needsCoverage = Number(lowLevel) > 0;
  const sellingNum = Number(selling);
  const perPieceSqft = Number(sqft) > 0 ? Number(sqft) : 0;
  const unitWord = basis === "SQFT" ? "sq ft" : "piece";
  // No separate name: built from the category and its details (e.g. "SPC Floor white 5mm 122x18").
  const autoName = [category?.name, ...(category?.fieldDefinitions ?? []).map((f) => attrs[f.key]?.trim())].filter(Boolean).join(" ") || code || "Product";
  // Editing an existing product and switching basis: show how its prices will be converted.
  const switching = !creating && item && basis !== item.priceBasis && perPieceSqft > 0;
  const conv = (p: number) => (basis === "SQFT" ? p / perPieceSqft : p * perPieceSqft);

  return (
    <ModalShell
      title={creating ? "New product" : `Edit product: ${product.code}`}
      subtitle="Everything about the product and its stock in one place."
      onClose={onClose}
      wide
    >
      <form onSubmit={handle} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Category *">
            <select name="categoryId" required value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputCls}>
              <option value="">Choose…</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Product code *" hint="Also used as the stock code (SKU).">
            <input
              name="code"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="TEST-001"
              className={`${inputCls} font-mono uppercase`}
            />
          </Field>
        </div>
        <input type="hidden" name="name" value={autoName} />

        {!category && <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">Choose a category to fill in its details, such as Colour, Thickness and Size.</p>}
        {category && category.fieldDefinitions.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-3">
            {category.fieldDefinitions.map((f) => (
              <Field key={f.key} label={`${f.label}${f.required ? " *" : ""}`}>
                <input
                  name={`attr_${f.key}`}
                  type={f.type === "number" ? "number" : "text"}
                  step={f.type === "number" ? "any" : undefined}
                  required={Boolean(f.required)}
                  value={attrs[f.key] ?? ""}
                  onChange={(e) => setAttrs({ ...attrs, [f.key]: e.target.value })}
                  className={inputCls}
                />
              </Field>
            ))}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Pieces per box *" hint="Stock is counted in pieces.">
            <input
              name="unitsPerBox"
              type="number"
              step="1"
              min="1"
              required
              value={perBox || ""}
              onChange={(e) => setPerBox(Number(e.target.value) || 0)}
              className={inputCls}
            />
          </Field>
          <Field
            label={`Coverage (sq ft per piece)${basis === "SQFT" || needsCoverage ? " *" : ""}`}
            hint={basis === "SQFT" ? "Needed: prices are per sq ft." : needsCoverage ? "Needed for the low stock alert in sq ft." : "Leave blank if not measured."}
          >
            <input type="number" step="any" min="0" required={basis === "SQFT" || needsCoverage} value={sqft} onChange={(e) => setSqft(e.target.value)} placeholder="e.g. 2.5" className={inputCls} />
            <input type="hidden" name="sqftPerBox" value={sqftBox || ""} />
          </Field>
          <Field label="Low stock alert (sq ft)" hint={sqftBox > 0 ? `Warn when stock falls to this many sq ft (about ${Math.ceil((Number(lowLevel) || 0) / Number(sqft))} pcs).` : "Warn when stock falls to this many sq ft. Needs the coverage."}>
            <input name="lowStockLevel" type="number" step="any" min="0" value={lowLevel} onChange={(e) => setLowLevel(e.target.value)} className={inputCls} />
          </Field>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-slate-800">Priced per</p>
              <p className="text-xs text-slate-500">How you buy and sell it. Stock is always counted in pieces.</p>
            </div>
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-white p-1">
              {(["SQFT", "PIECE"] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setBasis(b)}
                  aria-pressed={basis === b}
                  className={`rounded-md px-4 py-1.5 text-sm font-medium ${basis === b ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
                >
                  {b === "SQFT" ? "Square foot" : "Piece"}
                </button>
              ))}
            </div>
          </div>
          <input type="hidden" name="priceBasis" value={basis} />
          {creating && (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label={`Selling price per ${unitWord} (${currency}) *`}>
                <input name="sellingPrice" type="number" step="0.01" min="0.01" required value={selling} onChange={(e) => setSelling(e.target.value)} className={inputCls} />
              </Field>
              <Field label={`Purchase price per ${unitWord} (${currency}) *`}>
                <input name="purchasePrice" type="number" step="0.01" min="0" required className={inputCls} />
              </Field>
            </div>
          )}
          {switching && item && (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Prices will be converted to per {unitWord}: selling {formatCurrency(item.sellingPrice, currency)} → <strong>{formatCurrency(conv(item.sellingPrice), currency)}</strong>
              {item.purchasePrice !== null && (
                <>
                  , purchase {formatCurrency(item.purchasePrice, currency)} → <strong>{formatCurrency(conv(item.purchasePrice), currency)}</strong>
                </>
              )}
              . Past invoices keep their prices.
            </p>
          )}
          {!creating && item && !switching && (
            <p className="mt-3 text-xs text-slate-500">
              Current price: {formatCurrency(item.sellingPrice, currency)} per {item.priceBasis === "SQFT" ? "sq ft" : "piece"}. Use <strong>Change price</strong> to change it.
            </p>
          )}
        </div>

        <Field label="Description">
          <textarea name="description" rows={2} defaultValue={product?.description ?? ""} placeholder="Optional: material, finish, where it is used…" className={inputCls} />
        </Field>
        <Field label="Image link" hint="Optional. Or add a photo later with the Barcode & photo button.">
          <input name="image" defaultValue={product?.image ?? ""} placeholder="https://…" className={inputCls} />
        </Field>

        {/* The stock item keeps the product's code as its SKU. */}
        <input type="hidden" name="sku" value={item?.sku ?? code} />

        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
          1 box = <strong>{perBox || "?"} pcs</strong>
          {sqftBox > 0 && (
            <>
              {" "}· 1 piece covers <strong>{sqft} sq ft</strong>, so 1 box covers <strong>{sqftBox} sq ft</strong>
            </>
          )}
          {creating && sellingNum > 0 && perBox > 0 && basis === "PIECE" && (
            <>
              {" "}· selling {formatCurrency(sellingNum, currency)}/pc = <strong>{formatCurrency(sellingNum * perBox, currency)}/box</strong>
            </>
          )}
          {creating && sellingNum > 0 && perBox > 0 && basis === "SQFT" && perPieceSqft > 0 && (
            <>
              {" "}· selling {formatCurrency(sellingNum, currency)}/sq ft = {formatCurrency(sellingNum * perPieceSqft, currency)}/pc ={" "}
              <strong>{formatCurrency(sellingNum * sqftBox, currency)}/box</strong>
            </>
          )}
        </p>

        <ErrorNote error={error} />
        <Footer busy={busy} label={creating ? "Create product" : "Save product"} onCancel={onClose} />
      </form>
    </ModalShell>
  );
}

export function ProductModal({
  product,
  categories,
  defaultCategoryId,
  request,
  canManage,
  onSubmit,
  onClose,
}: {
  product?: CatalogProductNode;
  categories: CatalogCategoryNode[];
  defaultCategoryId?: string;
  request: boolean;
  canManage: boolean;
  onSubmit: SubmitFn;
  onClose: () => void;
}) {
  const { busy, error, handle } = useSubmit(onSubmit);
  const title = product ? (request ? `Request change: ${product.code}` : `Edit product: ${product.code}`) : request ? "Request a new product" : "New product";

  return (
    <ModalShell title={title} subtitle="Pick a category and fill in the product details." onClose={onClose} wide>
      <form onSubmit={handle} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Category *">
          <select name="categoryId" required defaultValue={product?.categoryId ?? defaultCategoryId ?? ""} className={inputCls}>
            <option value="">Choose…</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
          <Field label="Design code *">
            <input name="code" required defaultValue={product?.code} placeholder="TEST-001" className={`${inputCls} font-mono uppercase`} />
          </Field>
          <Field label="Design name *">
            <input name="name" required defaultValue={product?.name} placeholder="Oak" className={inputCls} />
          </Field>
        </div>
        <Field label="Description">
          <textarea name="description" rows={3} defaultValue={product?.description ?? ""} placeholder="Optional: material, finish, where it is used…" className={inputCls} />
        </Field>
        {canManage && (
          <Field label="Image link" hint="Optional. A web address (https://…) of a photo.">
            <input name="image" defaultValue={product?.image ?? ""} placeholder="https://…" className={inputCls} />
          </Field>
        )}
        {request && <ReasonField what="product change" />}
        <ErrorNote error={error} />
        <Footer busy={busy} label={request ? "Submit request" : product ? "Save product" : "Create product"} onCancel={onClose} />
      </form>
    </ModalShell>
  );
}

// ---------------------------------------------------------------------------------------------
// Variant (colour)
// ---------------------------------------------------------------------------------------------

export function VariantModal({
  product,
  category,
  variant,
  template,
  request,
  canViewCost,
  currency,
  onSubmit,
  onClose,
}: {
  product: CatalogProductNode;
  category: CatalogCategoryNode;
  variant?: CatalogVariantNode;
  /** A variant to copy from (Duplicate), when adding a new one. */
  template?: CatalogVariantNode;
  request: boolean;
  canViewCost: boolean;
  currency: Currency;
  onSubmit: SubmitFn;
  onClose: () => void;
}) {
  const creating = !variant;
  // Admin edits change prices through "Change price" (keeps price history); every other mode asks for them here.
  const showPrices = creating || request;
  // New variants start from the one being duplicated, else from the last variant in this category.
  const lastInCategory = category.products.flatMap((p) => p.variants).at(-1);
  const seed = variant ?? template ?? lastInCategory;
  const [perBox, setPerBox] = useState<number>(seed?.unitsPerBox ?? 12);
  // Typed per PIECE; stored per box (x pieces per box). Stored 1 means "not measured" and shows blank.
  const [sqft, setSqft] = useState<string>(
    seed && seed.sqftPerBox !== 1 && seed.unitsPerBox > 0 ? String(Number((seed.sqftPerBox / seed.unitsPerBox).toFixed(4))) : ""
  );
  const sqftBox = Number(sqft) > 0 && perBox > 0 ? Number((Number(sqft) * perBox).toFixed(4)) : 0;
  // The low stock alert is in sq ft, so setting one needs the coverage (see lib/ledger lowStockUnit).
  const [lowLevel, setLowLevel] = useState<string>(String(seed?.lowStockLevel ?? 50));
  const needsCoverage = Number(lowLevel) > 0;
  const [selling, setSelling] = useState<string>(variant || template ? String((variant ?? template)!.sellingPrice) : "");
  const [attrs, setAttrs] = useState<Record<string, string>>(() => {
    if (variant) return { ...variant.attributes };
    const copy = { ...(template?.attributes ?? {}) };
    const first = category.fieldDefinitions[0];
    if (first) delete copy[first.key];
    return copy;
  });
  const suggestSku = (a: Record<string, string>) => {
    const first = category.fieldDefinitions[0];
    const part = first ? (a[first.key] ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase() : "";
    return `${product.code.replace(/[^A-Za-z0-9]/g, "")}-${part}`;
  };
  const [sku, setSku] = useState<string>(variant?.sku ?? suggestSku(attrs));
  const [skuTouched, setSkuTouched] = useState(false);
  const { busy, error, handle } = useSubmit(onSubmit);
  const sellingNum = Number(selling);
  const vBasis: PriceBasis = (variant ?? template ?? product.variants[0])?.priceBasis ?? "PIECE";
  const vWord = vBasis === "SQFT" ? "sq ft" : "piece";

  const title = creating
    ? request
      ? `Request a new variant for ${product.code}`
      : template
        ? `Duplicate ${template.sku}`
        : `Add variant to ${product.code}`
    : request
      ? `Request change: ${variant.sku}`
      : `Edit variant: ${variant.sku}`;

  return (
    <ModalShell title={title} subtitle={`${category.name} · ${product.code} ${product.name}`} onClose={onClose} wide>
      <form onSubmit={handle} className="space-y-5">
        {category.fieldDefinitions.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2">
            {category.fieldDefinitions.map((f) => (
              <Field key={f.key} label={`${f.label}${f.required ? " *" : ""}`}>
                <input
                  name={`attr_${f.key}`}
                  type={f.type === "number" ? "number" : "text"}
                  step={f.type === "number" ? "any" : undefined}
                  required={Boolean(f.required)}
                  value={attrs[f.key] ?? ""}
                  onChange={(e) => {
                    const next = { ...attrs, [f.key]: e.target.value };
                    setAttrs(next);
                    if (creating && !skuTouched) setSku(suggestSku(next));
                  }}
                  className={inputCls}
                />
              </Field>
            ))}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="SKU (unique code) *" hint={creating ? "Filled in from the product code and first detail; edit if you like." : "e.g. design code + colour code"}>
            <input
              name="sku"
              required
              value={sku}
              onChange={(e) => {
                setSku(e.target.value);
                setSkuTouched(true);
              }}
              className={`${inputCls} font-mono uppercase`}
            />
          </Field>
          <Field label="Pieces per box *" hint="For reference. Stock is counted in pieces.">
            <input
              name="unitsPerBox"
              type="number"
              step="1"
              min="1"
              required
              value={perBox || ""}
              onChange={(e) => setPerBox(Number(e.target.value) || 0)}
              className={inputCls}
            />
          </Field>
          <Field
            label={`Coverage (sq ft per piece)${needsCoverage ? " *" : ""}`}
            hint={needsCoverage ? "How many sq ft one piece covers. Needed for the low stock alert." : "How many sq ft one piece covers. Leave blank if not measured."}
          >
            <input
              type="number"
              step="any"
              min="0"
              required={needsCoverage}
              value={sqft}
              onChange={(e) => setSqft(e.target.value)}
              placeholder="e.g. 1.96"
              className={inputCls}
            />
            <input type="hidden" name="sqftPerBox" value={sqftBox || ""} />
          </Field>
          <Field label="Low stock alert (sq ft)" hint={sqftBox > 0 ? `Warn when stock falls to this many sq ft (about ${Math.ceil((Number(lowLevel) || 0) / Number(sqft))} pcs).` : "Warn when stock falls to this many sq ft. Needs the coverage."}>
            <input name="lowStockLevel" type="number" step="any" min="0" value={lowLevel} onChange={(e) => setLowLevel(e.target.value)} className={inputCls} />
          </Field>
        </div>

        {showPrices && (
          <div className="grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="priceBasis" value={vBasis} />
            <Field label={`Selling price per ${vWord} (${currency}) *`}>
              <input
                name="sellingPrice"
                type="number"
                step="0.01"
                min="0.01"
                required
                value={selling}
                onChange={(e) => setSelling(e.target.value)}
                className={inputCls}
              />
            </Field>
            {(canViewCost || (creating && request)) && (
              <Field
                label={`Purchase price per ${vWord} (${currency})${creating && request ? "" : " *"}`}
                hint={creating && request ? "Optional; the Admin can fill it in." : undefined}
              >
                <input
                  name="purchasePrice"
                  type="number"
                  step="0.01"
                  min="0"
                  required={!(creating && request)}
                  defaultValue={(variant ?? template)?.purchasePrice ?? ""}
                  className={inputCls}
                />
              </Field>
            )}
          </div>
        )}

        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
          Stock is counted in pieces. 1 box = <strong>{perBox || "?"} pcs</strong>
          {sqftBox > 0 && (
            <>
              {" "}· 1 piece covers <strong>{sqft} sq ft</strong>, so 1 box covers <strong>{sqftBox} sq ft</strong>
            </>
          )}
          {showPrices && sellingNum > 0 && perBox > 0 && (
            <>
              {" "}· selling {formatCurrency(sellingNum, currency)}/pc = <strong>{formatCurrency(sellingNum * perBox, currency)}/box</strong>
            </>
          )}
        </p>

        {request && <ReasonField what="variant change" />}
        <ErrorNote error={error} />
        <Footer busy={busy} label={request ? "Submit request" : creating ? "Add variant" : "Save variant"} onCancel={onClose} />
      </form>
    </ModalShell>
  );
}

// ---------------------------------------------------------------------------------------------
// Prices, history, archive
// ---------------------------------------------------------------------------------------------

export function PriceModal({
  variant,
  currency,
  onSubmit,
  onClose,
}: {
  variant: CatalogVariantNode;
  currency: Currency;
  onSubmit: SubmitFn;
  onClose: () => void;
}) {
  const { busy, error, handle } = useSubmit(onSubmit);
  return (
    <ModalShell title="Change price" subtitle={`${variant.sku} · per ${variant.priceBasis === "SQFT" ? "sq ft" : "piece"}`} onClose={onClose}>
      <form onSubmit={handle} className="space-y-4">
        <Field label={`Purchase price per ${variant.priceBasis === "SQFT" ? "sq ft" : "piece"} (${currency}) *`}>
          <input name="purchasePrice" type="number" step="0.01" min="0" required defaultValue={variant.purchasePrice ?? ""} className={inputCls} />
        </Field>
        <Field label={`Selling price per ${variant.priceBasis === "SQFT" ? "sq ft" : "piece"} (${currency}) *`}>
          <input name="sellingPrice" type="number" step="0.01" min="0.01" required defaultValue={variant.sellingPrice} className={inputCls} />
        </Field>
        <p className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600">
          The old price is kept in the price history. Past sales keep the price they were sold at.
        </p>
        <ErrorNote error={error} />
        <Footer busy={busy} label="Save price" onCancel={onClose} />
      </form>
    </ModalShell>
  );
}

export function ExtrasModal({ variant, onSubmit, onClose }: { variant: CatalogVariantNode; onSubmit: SubmitFn; onClose: () => void }) {
  const { busy, error, handle } = useSubmit(onSubmit);
  const [image, setImage] = useState(variant.imageUrl ?? "");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  async function upload(file: File) {
    setUploadError(null);
    if (file.size > 3 * 1024 * 1024) return setUploadError("The photo is larger than 3 MB.");
    setUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/receipts?kind=photo", { method: "POST", body });
      const json = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !json.url) throw new Error(json.error ?? "Upload failed.");
      setImage(json.url);
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <ModalShell title="Barcode & photo" subtitle={variant.sku} onClose={onClose}>
      <form onSubmit={handle} className="space-y-4">
        <Field label="Barcode" hint="Scan it with a barcode reader, or type it. Used by Stock Lookup.">
          <input name="barcode" defaultValue={variant.barcode ?? ""} maxLength={64} autoComplete="off" className={`${inputCls} font-mono`} />
        </Field>
        <Field label="Photo" hint="JPG, PNG or WebP, up to 3 MB.">
          <div className="space-y-2">
            {image && (
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={image} alt="" className="h-20 w-20 rounded-lg border border-slate-200 object-cover" />
                <button type="button" onClick={() => setImage("")} className="text-xs font-medium text-red-700 hover:underline">
                  Remove photo
                </button>
              </div>
            )}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={uploading}
              onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
              className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-indigo-700"
            />
            {uploading && <p className="text-xs text-slate-500">Uploading…</p>}
            {uploadError && <p className="text-xs text-red-600">{uploadError}</p>}
          </div>
        </Field>
        <input type="hidden" name="imageUrl" value={image} />
        <ErrorNote error={error} />
        <Footer busy={busy || uploading} label="Save" onCancel={onClose} />
      </form>
    </ModalShell>
  );
}

export function HistoryModal({
  variant,
  canViewCost,
  currency,
  onClose,
}: {
  variant: CatalogVariantNode;
  canViewCost: boolean;
  currency: Currency;
  onClose: () => void;
}) {
  return (
    <ModalShell title="Price history" subtitle={`${variant.sku} · last 10 changes`} onClose={onClose} wide>
      {variant.priceHistory.length === 0 ? (
        <p className="py-4 text-center text-sm text-slate-500">No price changes yet.</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs text-slate-500">
              <th className="py-2 pr-3 font-medium">From</th>
              {canViewCost && <th className="py-2 pr-3 text-right font-medium">Purchase</th>}
              <th className="py-2 pr-3 text-right font-medium">Selling</th>
              <th className="py-2 font-medium">Changed by</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {variant.priceHistory.map((row) => (
              <tr key={row.id}>
                <td className="py-2 pr-3 text-slate-600">{formatDateTime(row.effectiveFrom)}</td>
                {canViewCost && (
                  <td className="py-2 pr-3 text-right tabular-nums text-slate-700">
                    {row.purchasePrice === null ? "—" : formatCurrency(row.purchasePrice, currency)}
                  </td>
                )}
                <td className="py-2 pr-3 text-right font-semibold tabular-nums text-slate-900">
                  {formatCurrency(row.sellingPrice, currency)}
                  <span className="text-xs font-normal text-slate-400">{row.priceBasis === "SQFT" ? "/sq ft" : "/pc"}</span>
                </td>
                <td className="py-2 text-slate-600">{row.changedByName}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </ModalShell>
  );
}

export function ArchiveModal({
  entity,
  label,
  onConfirm,
  onClose,
}: {
  entity: CatalogEntity;
  label: string;
  onConfirm: SubmitFn;
  onClose: () => void;
}) {
  const { busy, error, handle } = useSubmit(onConfirm);
  const children = entity === "Category" ? " Its products are archived too." : entity === "Product" ? "" : "";
  return (
    <ModalShell title={`Archive ${entity.toLowerCase()}`} onClose={onClose}>
      <form onSubmit={handle} className="space-y-4">
        <p className="text-sm text-slate-600">
          Archive <strong>{label}</strong>?{children} History stays, and you can restore it from <strong>Archived</strong>.
        </p>
        <ErrorNote error={error} />
        <Footer busy={busy} label="Archive" onCancel={onClose} danger />
      </form>
    </ModalShell>
  );
}
