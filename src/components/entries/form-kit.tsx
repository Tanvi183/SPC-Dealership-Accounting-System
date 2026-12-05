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

/** Quantities are typed and stored in whole pieces only. */
export type Unit = "PIECE";

/** The typed quantity as whole pieces, or an error message (empty/zero gives neither). */
export function previewPieces(quantity: string): { pieces?: number; error?: string } {
  const q = Number(quantity);
  if (!quantity.trim() || !Number.isFinite(q) || q <= 0) return {};
  return Number.isInteger(q) ? { pieces: q } : { error: "Pieces must be a whole number" };
}

export function formatPiecesLabel(pieces: number): string {
  return `${pieces.toLocaleString("en-US")} pcs`;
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
                <span className="shrink-0 text-xs text-slate-500">{formatPiecesLabel(r.available)}</span>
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
  /** Whole pieces; what is saved. When entering by sq ft it is worked out from `sqft`. */
  quantity: string;
  /** How the quantity is typed: sq ft (sq-ft priced products) or pieces. */
  entry: "SQFT" | "PIECE";
  /** The sq ft typed when entry is SQFT. */
  sqft: string;
  unitPrice: string;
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
    unit: "PIECE",
    quantity: "",
    entry: "PIECE",
    sqft: "",
    unitPrice: "",
    discount: "",
    bucket: "SELLABLE",
    direction: "REMOVE",
    boxCost: "",
    ...partial,
  };
}

export type LineMode = "stock-in" | "sale" | "adjustment";

/** Sq ft covered by some pieces of a product. */
export function sqftFor(v: { unitsPerBox: number; sqftPerBox: number }, pieces: number): number {
  return v.unitsPerBox > 0 ? (pieces * v.sqftPerBox) / v.unitsPerBox : 0;
}

/** What the price multiplies on a line: pieces, or the sq ft they cover (SQFT pricing). */
export function billedFor(v: { priceBasis: "PIECE" | "SQFT"; unitsPerBox: number; sqftPerBox: number }, pieces: number): number {
  return v.priceBasis === "SQFT" ? sqftFor(v, pieces) : pieces;
}

/** Sq ft covered by one piece (0 when not measured). */
export function sqftPerPiece(v: { unitsPerBox: number; sqftPerBox: number }): number {
  return v.unitsPerBox > 0 ? v.sqftPerBox / v.unitsPerBox : 0;
}

/** Whole pieces needed to cover some sq ft (rounded up: tiles are not cut at the counter). */
export function piecesForSqft(v: { unitsPerBox: number; sqftPerBox: number }, sqft: string): number | undefined {
  const n = Number(sqft);
  const per = sqftPerPiece(v);
  if (!sqft.trim() || !Number.isFinite(n) || n <= 0 || per <= 0) return undefined;
  return Math.ceil(n / per - 1e-9);
}

export function perUnit(basis: "PIECE" | "SQFT"): string {
  return basis === "SQFT" ? "sq ft" : "piece";
}

/** Rounds a sq ft figure for display (at most 2 decimals). */
export function sqftLabel(n: number): string {
  return `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} sq ft`;
}

/** Value preview of a line: price x (pieces or sq ft) - discount. */
export function lineAmount(line: LineState): number | null {
  if (!line.variant) return null;
  const { pieces } = previewPieces(line.quantity);
  const price = Number(line.unitPrice);
  if (pieces === undefined || !Number.isFinite(price)) return null;
  const gross = Math.round(price * billedFor(line.variant, pieces) * 100) / 100;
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
      entry: mode !== "adjustment" && v.priceBasis === "SQFT" && sqftPerPiece(v) > 0 ? "SQFT" : "PIECE",
      sqft: "",
      quantity: "",
      batch: mode === "sale" ? firstBatch : mode === "stock-in" ? "" : "",
      unitPrice: mode === "sale" ? v.sellingPrice : mode === "stock-in" ? (v.purchasePrice ?? "") : "",
    });
  }

  return (
    <div className="space-y-3">
      {lines.map((line, idx) => {
        const v = line.variant;
        const preview = v ? previewPieces(line.quantity) : {};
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
                    In stock {formatPiecesLabel(v.available)}
                    {v.unitsPerBox > 1 && <span className="text-slate-400"> (1 box = {v.unitsPerBox} pcs)</span>}
                    {v.priceBasis === "SQFT" && (
                      <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                        Priced per sq ft · {sqftLabel(sqftFor(v, 1))}/pc
                      </span>
                    )}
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

                <Field label="Batch / lot" hint={mode === "sale" && batchInfo ? `Available ${formatPiecesLabel(batchInfo.quantity)}` : undefined}>
                  {mode === "sale" ? (
                    <select value={line.batch} onChange={(e) => update(line.key, { batch: e.target.value })} className={inputCls}>
                      {v.batches.length === 0 && <option value="">No stock</option>}
                      {v.batches.map((b) => (
                        <option key={b.batch || "none"} value={b.batch}>
                          {(b.batch || "No batch") + ` — ${formatPiecesLabel(b.quantity)}`}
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

                {(() => {
                  const canSqft = mode !== "adjustment" && sqftPerPiece(v) > 0;
                  const bySqft = canSqft && line.entry === "SQFT";
                  const toggle = canSqft ? (
                    <span className="ml-auto inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[11px] font-semibold">
                      {(["SQFT", "PIECE"] as const).map((u) => (
                        <button
                          key={u}
                          type="button"
                          aria-pressed={line.entry === u}
                          onClick={() =>
                            update(line.key, {
                              entry: u,
                              // Carry the figure over so switching never loses what was typed.
                              sqft: u === "SQFT" && preview.pieces ? String(Number(sqftFor(v, preview.pieces).toFixed(2))) : line.sqft,
                            })
                          }
                          className={cn("rounded px-1.5 py-0.5", line.entry === u ? "bg-slate-900 text-white" : "text-slate-500 hover:bg-slate-100")}
                        >
                          {u === "SQFT" ? "sq ft" : "pcs"}
                        </button>
                      ))}
                    </span>
                  ) : null;
                  const typed = Number(line.sqft);
                  const covered = preview.pieces ? sqftFor(v, preview.pieces) : 0;
                  const hint = bySqft
                    ? preview.pieces
                      ? `= ${formatPiecesLabel(preview.pieces)}${covered - typed > 0.005 ? ` (covers ${sqftLabel(covered)})` : ""}`
                      : `1 pc = ${sqftLabel(sqftPerPiece(v))}`
                    : (preview.error ?? (canSqft && preview.pieces ? `= ${sqftLabel(covered)}` : undefined));
                  return (
                    <div>
                      <div className="mb-1 flex items-center gap-2">
                        <span className="text-xs font-medium text-slate-700">Quantity ({bySqft ? "sq ft" : "pieces"})</span>
                        {toggle}
                      </div>
                      {bySqft ? (
                        <input
                          inputMode="decimal"
                          value={line.sqft}
                          onChange={(e) => {
                            const pcs = piecesForSqft(v, e.target.value);
                            update(line.key, { sqft: e.target.value, quantity: pcs ? String(pcs) : "" });
                          }}
                          className={cn(inputCls, overStock && "border-red-400")}
                          placeholder="0"
                        />
                      ) : (
                        <input
                          inputMode="numeric"
                          value={line.quantity}
                          onChange={(e) => update(line.key, { quantity: e.target.value })}
                          className={cn(inputCls, overStock && "border-red-400")}
                          placeholder="0"
                        />
                      )}
                      {hint && <p className={cn("mt-1 text-xs", preview.error && !bySqft ? "text-red-600" : "text-slate-500")}>{hint}</p>}
                    </div>
                  );
                })()}

                {(mode === "sale" || mode === "stock-in") && (
                  <Field
                    label={`${mode === "sale" ? "Price" : "Cost"} per ${perUnit(v.priceBasis)} (${currency})`}
                    hint={mode === "sale" && line.unitPrice !== v.sellingPrice ? `List price ${v.sellingPrice}/${perUnit(v.priceBasis)}` : undefined}
                  >
                    <input inputMode="decimal" value={line.unitPrice} onChange={(e) => update(line.key, { unitPrice: e.target.value })} className={inputCls} />
                  </Field>
                )}
                {mode === "sale" && (
                  <Field label={`Discount (${currency})`}>
                    <input inputMode="decimal" value={line.discount} onChange={(e) => update(line.key, { discount: e.target.value })} placeholder="0" className={inputCls} />
                  </Field>
                )}
                {mode === "adjustment" && line.direction === "ADD" && (
                  <Field
                    label={`${line.bucket === "DAMAGED" ? "Salvage value" : "Cost"} per piece (${currency})`}
                    hint={line.bucket === "DAMAGED" ? "Optional; blank = no value (written off)" : "Optional; blank = average cost"}
                  >
                    <input inputMode="decimal" value={line.boxCost} onChange={(e) => update(line.key, { boxCost: e.target.value })} className={inputCls} />
                  </Field>
                )}
              </div>
            )}

            {overStock && <p className="mt-2 text-xs font-medium text-red-700">More than the stock available in this batch.</p>}
            {(mode === "sale" || mode === "stock-in") && amount !== null && (
              <p className="mt-2 text-right text-sm font-semibold tabular-nums text-slate-900">
                {v?.priceBasis === "SQFT" && preview.pieces ? (
                  <span className="mr-2 font-normal text-slate-500">
                    {formatPiecesLabel(preview.pieces)} = {sqftLabel(sqftFor(v, preview.pieces))} × {money(Number(line.unitPrice) || 0)}
                  </span>
                ) : null}
                Line total {money(amount)}
              </p>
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
/**
 * Leaves a "new" form without saving: back to the entry being fixed (?edit=id) or to the list
 * (/stock-in/new -> /stock-in). Partner transactions live under /partners.
 */
export function leaveForm() {
  const { pathname, search } = window.location;
  const base = pathname.replace(/\/new$/, "");
  const edit = new URLSearchParams(search).get("edit");
  const list = base === "/partners/transactions" ? "/partners" : base;
  window.location.assign(edit ? `${base}/${encodeURIComponent(edit)}` : list);
}

export function FormFooter({ busy, error, label, note }: { busy: boolean; error: string | null; label: string; note?: string }) {
  return (
    <div className="space-y-3">
      {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {note && <p className="text-xs text-slate-500">{note}</p>}
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={leaveForm}
            className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {busy ? "Saving..." : label}
          </button>
        </div>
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
    // Always whole pieces: a sq ft entry was already rounded up to pieces above.
    quantity: l.quantity,
    ...(mode !== "adjustment" ? { unitPrice: l.unitPrice } : {}),
    ...(mode === "sale" ? { discount: l.discount } : {}),
    ...(mode === "adjustment" ? { bucket: l.bucket, direction: l.direction, boxCost: l.direction === "ADD" ? l.boxCost : "" } : {}),
  }));
}
