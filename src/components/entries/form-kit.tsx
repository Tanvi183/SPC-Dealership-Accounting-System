"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Loader2, Plus, Search, Trash2 } from "lucide-react";
import type { VariantOption } from "@/lib/variant-options";
import { cn } from "@/lib/utils";

/**
 * Client building blocks for entry forms: inputs, a searchable select, the product picker and the
 * line editor shared by Stock In, Sales and Adjustments. Figures shown here are previews; the
 * server recomputes everything from the submitted quantities and prices.
 */

export const inputCls =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15";

export function Field({ label, children, hint, className }: { label: string; children: React.ReactNode; hint?: string; className?: string }) {
  return (
    <label className={cn("block text-xs font-medium text-slate-700", className)}>
      <span className="mb-1 block">{label}</span>
      {children}
      {hint && <span className="mt-1 block font-normal text-slate-500">{hint}</span>}
    </label>
  );
}

// ---------------------------------------------------------------------------------------------
// Unit conversion previews (numbers; display only)
// ---------------------------------------------------------------------------------------------

export type Unit = "BOX" | "PIECE" | "SQFT";

/** Whole pieces for a typed quantity, or an error message. Mirrors src/lib/ledger.ts. */
export function previewPieces(quantity: string, unit: Unit, unitsPerBox: number, sqftPerBox: number): { pieces?: number; error?: string } {
  const q = Number(quantity);
  if (!quantity.trim() || !Number.isFinite(q) || q <= 0) return {};
  if (unit === "PIECE") return Number.isInteger(q) ? { pieces: q } : { error: "Pieces must be whole" };
  if (unit === "BOX") {
    const p = Math.round(q * unitsPerBox * 1e6) / 1e6;
    return Number.isInteger(p) ? { pieces: p } : { error: `Not a whole number of pieces (1 box = ${unitsPerBox} pcs)` };
  }
  if (sqftPerBox <= 0) return { error: "No sq ft size for this product" };
  return { pieces: Math.ceil(Math.round((q * unitsPerBox * 1e6) / sqftPerBox) / 1e6) };
}

export function formatPiecesLabel(pieces: number, unitsPerBox: number): string {
  if (unitsPerBox <= 1) return `${pieces} pcs`;
  const sign = pieces < 0 ? "-" : "";
  const abs = Math.abs(pieces);
  const boxes = Math.floor(abs / unitsPerBox);
  const loose = abs - boxes * unitsPerBox;
  const parts = [];
  if (boxes) parts.push(`${boxes} box`);
  if (loose || !boxes) parts.push(`${loose} pcs`);
  return sign + parts.join(" + ");
}

export function money(n: number): string {
  return Number.isFinite(n) ? n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—";
}

// ---------------------------------------------------------------------------------------------
// Searchable select (parties, invoices)
// ---------------------------------------------------------------------------------------------

export interface Option {
  value: string;
  label: string;
  hint?: string;
}

export function SearchSelect({
  options,
  value,
  onChange,
  placeholder = "Search...",
}: {
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? options.filter((o) => `${o.label} ${o.hint ?? ""}`.toLowerCase().includes(s)) : options;
    const selected = options.find((o) => o.value === value);
    return selected && !list.includes(selected) ? [selected, ...list.slice(0, 199)] : list.slice(0, 200);
  }, [options, q, value]);
  return (
    <div className="space-y-1.5">
      {options.length > 8 && (
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} className={inputCls} />
      )}
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
        <option value="">— Select —</option>
        {filtered.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
            {o.hint ? ` · ${o.hint}` : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Product picker
// ---------------------------------------------------------------------------------------------

export function VariantPicker({ onSelect }: { onSelect: (v: VariantOption) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<VariantOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const listId = useId();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (!q.trim()) {
      setResults([]);
      return;
    }
    timer.current = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/variants/search?q=${encodeURIComponent(q)}`);
        const json = (await res.json()) as { results?: VariantOption[] };
        setResults(json.results ?? []);
        setOpen(true);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 250);
  }, [q]);

  return (
    <div className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => results.length && setOpen(true)}
          placeholder="Search product code, name or SKU"
          className={cn(inputCls, "pl-9")}
          aria-controls={listId}
        />
        {loading && <Loader2 className="absolute right-3 top-2.5 h-4 w-4 animate-spin text-slate-400" />}
      </div>
      {open && results.length > 0 && (
        <ul id={listId} className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {results.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => {
                  onSelect(r);
                  setQ("");
                  setResults([]);
                  setOpen(false);
                }}
                className="flex w-full items-start justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-slate-50"
              >
                <span>
                  <span className="font-mono text-xs font-semibold">{r.sku}</span>{" "}
                  <span className="text-slate-700">{r.productName}</span>
                  {r.attributes && <span className="block text-xs text-slate-500">{r.attributes}</span>}
                </span>
                <span className="shrink-0 text-xs text-slate-500">{formatPiecesLabel(r.available, r.unitsPerBox)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Line editor
// ---------------------------------------------------------------------------------------------

export interface LineState {
  key: string;
  variant: VariantOption | null;
  batch: string;
  unit: Unit;
  quantity: string;
  boxPrice: string;
  discount: string;
  bucket: "SELLABLE" | "DAMAGED";
  direction: "ADD" | "REMOVE";
  boxCost: string;
}

let lineSeq = 0;
export function newLine(partial: Partial<LineState> = {}): LineState {
  lineSeq += 1;
  return {
    key: `l${Date.now()}${lineSeq}`,
    variant: null,
    batch: "",
    unit: "BOX",
    quantity: "",
    boxPrice: "",
    discount: "",
    bucket: "SELLABLE",
    direction: "REMOVE",
    boxCost: "",
    ...partial,
  };
}

export type LineMode = "stock-in" | "sale" | "adjustment";

/** Value preview of a line: price x pieces / pieces-per-box - discount. */
export function lineAmount(line: LineState): number | null {
  if (!line.variant) return null;
  const { pieces } = previewPieces(line.quantity, line.unit, line.variant.unitsPerBox, line.variant.sqftPerBox);
  const price = Number(line.boxPrice);
  if (pieces === undefined || !Number.isFinite(price)) return null;
  const gross = Math.round(((price * pieces) / line.variant.unitsPerBox) * 100) / 100;
  return gross - (Number(line.discount) || 0);
}

export function LineEditor({
  mode,
  lines,
  onChange,
  currency,
}: {
  mode: LineMode;
  lines: LineState[];
  onChange: (next: LineState[]) => void;
  currency: string;
}) {
  const update = (key: string, patch: Partial<LineState>) =>
    onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  function pick(key: string, v: VariantOption) {
    const firstBatch = v.batches.find((b) => b.quantity > 0)?.batch ?? "";
    update(key, {
      variant: v,
      batch: mode === "sale" ? firstBatch : mode === "stock-in" ? "" : "",
      boxPrice: mode === "sale" ? v.sellingPrice : mode === "stock-in" ? (v.purchasePrice ?? "") : "",
    });
  }

  return (
    <div className="space-y-3">
      {lines.map((line, idx) => {
        const v = line.variant;
        const preview = v ? previewPieces(line.quantity, line.unit, v.unitsPerBox, v.sqftPerBox) : {};
        const batchInfo = v?.batches.find((b) => b.batch === line.batch);
        const amount = lineAmount(line);
        const overStock =
          mode === "sale" && v && preview.pieces !== undefined && preview.pieces > (batchInfo?.quantity ?? 0);
        return (
          <div key={line.key} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">Line {idx + 1}</span>
              <button
                type="button"
                onClick={() => onChange(lines.filter((l) => l.key !== line.key))}
                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                aria-label={`Remove line ${idx + 1}`}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>

            {v ? (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 text-sm">
                <span>
                  <span className="font-mono text-xs font-semibold">{v.sku}</span> {v.productName}
                  {v.attributes && <span className="text-slate-500"> · {v.attributes}</span>}
                  <span className="block text-xs text-slate-500">
                    1 box = {v.unitsPerBox} pcs{v.sqftPerBox > 1 ? ` = ${v.sqftPerBox} sq ft` : ""} · in stock{" "}
                    {formatPiecesLabel(v.available, v.unitsPerBox)}
                  </span>
                </span>
                <button type="button" onClick={() => update(line.key, { variant: null })} className="text-xs font-medium text-indigo-700 hover:underline">
                  Change
                </button>
              </div>
            ) : (
              <div className="mb-3">
                <VariantPicker onSelect={(opt) => pick(line.key, opt)} />
              </div>
            )}

            {v && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {mode === "adjustment" && (
                  <>
                    <Field label="Change">
                      <select value={line.direction} onChange={(e) => update(line.key, { direction: e.target.value as LineState["direction"] })} className={inputCls}>
                        <option value="REMOVE">Remove (breakage, shortage)</option>
                        <option value="ADD">Add (found, correction)</option>
                      </select>
                    </Field>
                    <Field label="Stock bucket">
                      <select value={line.bucket} onChange={(e) => update(line.key, { bucket: e.target.value as LineState["bucket"] })} className={inputCls}>
                        <option value="SELLABLE">Sellable</option>
                        <option value="DAMAGED">Damaged</option>
                      </select>
                    </Field>
                  </>
                )}

                <Field label="Batch / lot" hint={mode === "sale" && batchInfo ? `Available ${formatPiecesLabel(batchInfo.quantity, v.unitsPerBox)}` : undefined}>
                  {mode === "sale" ? (
                    <select value={line.batch} onChange={(e) => update(line.key, { batch: e.target.value })} className={inputCls}>
                      {v.batches.length === 0 && <option value="">No stock</option>}
                      {v.batches.map((b) => (
                        <option key={b.batch || "none"} value={b.batch}>
                          {(b.batch || "No batch") + ` — ${formatPiecesLabel(b.quantity, v.unitsPerBox)}`}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <>
                      <input
                        value={line.batch}
                        onChange={(e) => update(line.key, { batch: e.target.value.toUpperCase() })}
                        list={`${line.key}-batches`}
                        placeholder="Optional"
                        className={inputCls}
                      />
                      <datalist id={`${line.key}-batches`}>
                        {v.batches.map((b) => (
                          <option key={b.batch} value={b.batch} />
                        ))}
                      </datalist>
                    </>
                  )}
                </Field>

                <Field
                  label="Quantity"
                  hint={preview.error ?? (preview.pieces !== undefined ? `= ${formatPiecesLabel(preview.pieces, v.unitsPerBox)}` : undefined)}
                >
                  <div className="flex gap-1.5">
                    <input
                      inputMode="decimal"
                      value={line.quantity}
                      onChange={(e) => update(line.key, { quantity: e.target.value })}
                      className={cn(inputCls, overStock && "border-red-400")}
                      placeholder="0"
                    />
                    <select value={line.unit} onChange={(e) => update(line.key, { unit: e.target.value as Unit })} className={cn(inputCls, "w-24")}>
                      <option value="BOX">Box</option>
                      <option value="PIECE">Pcs</option>
                      {v.sqftPerBox > 1 && <option value="SQFT">Sq ft</option>}
                    </select>
                  </div>
                </Field>

                {(mode === "sale" || mode === "stock-in") && (
                  <Field
                    label={`${mode === "sale" ? "Price" : "Cost"} per box (${currency})`}
                    hint={mode === "sale" && line.boxPrice !== v.sellingPrice ? `List price ${v.sellingPrice}` : undefined}
                  >
                    <input inputMode="decimal" value={line.boxPrice} onChange={(e) => update(line.key, { boxPrice: e.target.value })} className={inputCls} />
                  </Field>
                )}
                {mode === "sale" && (
                  <Field label={`Discount (${currency})`}>
                    <input inputMode="decimal" value={line.discount} onChange={(e) => update(line.key, { discount: e.target.value })} placeholder="0" className={inputCls} />
                  </Field>
                )}
                {mode === "adjustment" && line.direction === "ADD" && (
                  <Field
                    label={`${line.bucket === "DAMAGED" ? "Salvage value" : "Cost"} per box (${currency})`}
                    hint={line.bucket === "DAMAGED" ? "Optional; blank = no value (written off)" : "Optional; blank = average cost"}
                  >
                    <input inputMode="decimal" value={line.boxCost} onChange={(e) => update(line.key, { boxCost: e.target.value })} className={inputCls} />
                  </Field>
                )}
              </div>
            )}

            {overStock && <p className="mt-2 text-xs font-medium text-red-700">More than the stock available in this batch.</p>}
            {(mode === "sale" || mode === "stock-in") && amount !== null && (
              <p className="mt-2 text-right text-sm font-semibold tabular-nums text-slate-900">Line total {money(amount)}</p>
            )}
          </div>
        );
      })}

      <button
        type="button"
        onClick={() => onChange([...lines, newLine()])}
        className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        <Plus className="h-4 w-4" /> Add item
      </button>
    </div>
  );
}

/** Submit bar with error display, used at the bottom of every entry form. */
export function FormFooter({ busy, error, label, note }: { busy: boolean; error: string | null; label: string; note?: string }) {
  return (
    <div className="space-y-3">
      {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {note && <p className="text-xs text-slate-500">{note}</p>}
        <button
          type="submit"
          disabled={busy}
          className="ml-auto inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {busy ? "Saving..." : label}
        </button>
      </div>
    </div>
  );
}

/** Serializes editor lines for the server (strings; the server validates and converts). */
export function serializeLines(mode: LineMode, lines: LineState[]) {
  return lines.map((l) => ({
    variantId: l.variant?.id ?? "",
    batch: l.batch,
    unit: l.unit,
    quantity: l.quantity,
    ...(mode !== "adjustment" ? { boxPrice: l.boxPrice } : {}),
    ...(mode === "sale" ? { discount: l.discount } : {}),
    ...(mode === "adjustment" ? { bucket: l.bucket, direction: l.direction, boxCost: l.direction === "ADD" ? l.boxCost : "" } : {}),
  }));
}
