"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Info, PackagePlus, SlidersHorizontal } from "lucide-react";
import { saveEntryAction } from "@/app/(dashboard)/entries/actions";
import { Field, LineEditor, duplicateLineKeys, inputCls, newLine, serializeLines, sqftFor, type LineState } from "@/components/entries/form-kit";
import { Step, SummaryActions, SummaryRow as Row } from "@/components/entries/form-steps";
import { DatePicker } from "@/components/ui/date-picker";

export interface AdjustmentFormValues {
  date: string;
  /** Opening stock: goods on hand before using the system (adds only, kept out of profit). */
  opening: boolean;
  reason: string;
  note: string;
  lines: LineState[];
}

const OPENING_REASON = "Opening stock";

export function AdjustmentForm({
  initial,
  currency,
  editId,
  isAdmin,
}: {
  initial: AdjustmentFormValues;
  currency: string;
  editId?: string;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState<AdjustmentFormValues>(() => {
    const lines = initial.lines.length ? initial.lines : [newLine(initial.opening ? { direction: "ADD" } : {})];
    return { ...initial, lines };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<AdjustmentFormValues>) => setV((cur) => ({ ...cur, ...patch }));
  // Opening stock only adds: lines added later default to Remove, so force them here.
  const setLines = (lines: LineState[]) => set({ lines: v.opening ? lines.map((l) => (l.direction === "ADD" ? l : { ...l, direction: "ADD" })) : lines });

  function chooseOpening(opening: boolean) {
    if (opening === v.opening) return;
    set({
      opening,
      lines: opening ? v.lines.map((l) => ({ ...l, direction: "ADD" as const })) : v.lines,
      // Fill in (or clear) the standard reason, but never overwrite one the user typed.
      reason: opening ? v.reason.trim() || OPENING_REASON : v.reason === OPENING_REASON ? "" : v.reason,
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await saveEntryAction(
        "STOCK_ADJUSTMENT",
        { date: v.date, opening: v.opening, reason: v.reason, note: v.note, lines: serializeLines("adjustment", v.lines) },
        editId
      );
      if (!res.ok || !res.id) {
        setError(res.error ?? "Could not save.");
        return;
      }
      router.push(`/stock-adjustments/${res.id}`);
      router.refresh();
    } catch {
      setError("Request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  // Sellable removals that have no matching "add to Damaged" line yet.
  const sameStock = (a: LineState, b: LineState) => a.variant?.id === b.variant?.id && a.batch === b.batch;
  const movable = v.opening
    ? []
    : v.lines.filter(
        (l) =>
          l.variant &&
          Number(l.quantity) > 0 &&
          l.bucket === "SELLABLE" &&
          l.direction === "REMOVE" &&
          !v.lines.some((d) => d.bucket === "DAMAGED" && d.direction === "ADD" && sameStock(d, l))
      );
  const moveToDamaged = () =>
    set({
      lines: [
        ...v.lines.filter((l) => l.variant), // drop blank lines
        ...movable.map((l) =>
          newLine({ variant: l.variant, batch: l.batch, unit: l.unit, quantity: l.quantity, bucket: "DAMAGED", direction: "ADD" })
        ),
      ],
    });

  // Running totals of what the lines add / remove, in pieces and (where products have it) sq ft.
  const totals = v.lines.reduce(
    (a, l) => {
      const pcs = Number(l.quantity);
      if (!l.variant || !(pcs > 0)) return a;
      const sign = l.direction === "ADD" ? 1 : -1;
      a.pcs[sign > 0 ? "add" : "remove"] += pcs;
      if (l.variant.sqftPerBox !== 1) a.sqft[sign > 0 ? "add" : "remove"] += sqftFor(l.variant, pcs);
      return a;
    },
    { pcs: { add: 0, remove: 0 }, sqft: { add: 0, remove: 0 } }
  );
  const n = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 2 });

  const filled = v.lines.filter((l) => l.variant);
  const linesReady = filled.length > 0 && filled.every((l) => Number(l.quantity) > 0);
  const dups = duplicateLineKeys(v.lines, "adjustment");
  const reasonReady = v.reason.trim().length >= 3;
  const ready = reasonReady && linesReady && dups.size === 0;
  const dateLabel = v.date
    ? new Date(`${v.date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })
    : "—";

  return (
    <form onSubmit={submit} className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      {/* ---------------- Steps ---------------- */}
      <div className="min-w-0 space-y-5">
        <Step n={1} title="Type and reason" done={reasonReady && Boolean(v.date)}>
          <div className="mb-4 grid gap-2 sm:grid-cols-2">
            {[
              { opening: false, icon: SlidersHorizontal, title: "Adjustment", text: "Breakage, shortage, count correction" },
              { opening: true, icon: PackagePlus, title: "Opening stock", text: "Stock on hand before using the system" },
            ].map((o) => (
              <button
                key={o.title}
                type="button"
                aria-pressed={v.opening === o.opening}
                onClick={() => chooseOpening(o.opening)}
                className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-left transition ${
                  v.opening === o.opening ? "border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500" : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                    v.opening === o.opening ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-500"
                  }`}
                >
                  <o.icon className="h-[18px] w-[18px]" />
                </span>
                <span>
                  <span className="block text-sm font-semibold text-slate-900">{o.title}</span>
                  <span className="block text-xs text-slate-500">{o.text}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Date *" hint={v.opening ? "The day you start using the system" : undefined}>
              <DatePicker required value={v.date} onChange={(date) => set({ date })} className={inputCls} />
            </Field>
            <Field label="Reason *" className="sm:col-span-2" hint={v.opening ? undefined : "Kept with the entry and shown to the approver"}>
              <input
                required
                value={v.reason}
                onChange={(e) => set({ reason: e.target.value })}
                placeholder={v.opening ? OPENING_REASON : "e.g. 3 boxes broken while unloading"}
                className={inputCls}
              />
            </Field>
          </div>
        </Step>

        <Step
          n={2}
          title={v.opening ? "Products on hand" : "Products"}
          done={linesReady && dups.size === 0}
          hint={
            v.opening
              ? "Search each product and enter what you have: sq ft or pieces. Leave the cost blank to use the catalog cost."
              : "Search a product, choose add or remove and the stock bucket, then enter sq ft or pieces."
          }
        >
          <LineEditor mode="adjustment" opening={v.opening} lines={v.lines} onChange={setLines} currency={currency} />
          {!v.opening &&
            (movable.length > 0 ? (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
                <span>
                  Broken but kept? Move {movable.length === 1 ? "this stock" : "these lines"} into Damaged instead of writing{" "}
                  {movable.length === 1 ? "it" : "them"} off.
                </span>
                <button type="button" onClick={moveToDamaged} className="rounded-lg bg-indigo-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-800">
                  Move to Damaged
                </button>
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-500">
                To move stock to Damaged, remove it from Sellable: a &quot;Move to Damaged&quot; button then adds the matching line.
              </p>
            ))}
        </Step>

        <Step n={3} title="Note" done={Boolean(v.note.trim())} hint="Optional: who counted, where it happened, anything useful.">
          <textarea rows={2} value={v.note} onChange={(e) => set({ note: e.target.value })} placeholder="Optional" className={inputCls} />
        </Step>
      </div>

      {/* ---------------- Summary ---------------- */}
      <aside className="lg:sticky lg:top-20 lg:self-start">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-5 py-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Summary</p>
            <p className="mt-1 flex items-center gap-2 text-base font-semibold text-slate-900">
              {v.opening ? <PackagePlus className="h-4 w-4 text-emerald-600" /> : <SlidersHorizontal className="h-4 w-4 text-indigo-600" />}
              {v.opening ? "Opening stock" : "Stock adjustment"}
            </p>
            {v.reason.trim() !== OPENING_REASON && <p className="mt-0.5 truncate text-xs text-slate-500">{v.reason.trim() || "No reason yet"}</p>}
          </div>
          <dl className="space-y-2 px-5 py-4 text-sm">
            <Row label="Date">{dateLabel}</Row>
            <Row label="Products">{filled.length}</Row>
            <div className={`rounded-lg px-3 py-2 ${totals.pcs.add ? "bg-emerald-50" : "bg-slate-50"}`}>
              <div className="flex items-baseline justify-between">
                <dt className={`font-medium ${totals.pcs.add ? "text-emerald-800" : "text-slate-500"}`}>{v.opening ? "Stock on hand" : "Adding"}</dt>
                <dd className={`font-bold tabular-nums ${totals.pcs.add ? "text-emerald-800" : "text-slate-400"}`}>{n(totals.pcs.add)} pcs</dd>
              </div>
              {totals.sqft.add > 0 && <p className="text-right text-xs font-semibold tabular-nums text-emerald-700">{n(totals.sqft.add)} sq ft</p>}
            </div>
            {!v.opening && (
              <div className={`rounded-lg px-3 py-2 ${totals.pcs.remove ? "bg-red-50" : "bg-slate-50"}`}>
                <div className="flex items-baseline justify-between">
                  <dt className={`font-medium ${totals.pcs.remove ? "text-red-800" : "text-slate-500"}`}>Removing</dt>
                  <dd className={`font-bold tabular-nums ${totals.pcs.remove ? "text-red-800" : "text-slate-400"}`}>{n(totals.pcs.remove)} pcs</dd>
                </div>
                {totals.sqft.remove > 0 && <p className="text-right text-xs font-semibold tabular-nums text-red-700">{n(totals.sqft.remove)} sq ft</p>}
              </div>
            )}
          </dl>

          <p className="mx-5 mb-4 flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            {v.opening
              ? "Adds the stock and its value. Not counted as profit; cash and the company balance do not change."
              : "Removed stock counts as a loss at average cost, added stock as a gain. Moving to Damaged books the loss now."}
          </p>
          {error && <p className="mx-5 mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

          <SummaryActions
            busy={busy}
            ready={ready}
            label={editId ? "Resubmit for approval" : isAdmin ? "Save and approve" : "Submit for approval"}
            help={
              !ready
                ? !reasonReady
                  ? "Give the reason (at least 3 characters)."
                  : !linesReady
                    ? "Add at least one product with a quantity."
                    : "Combine the lines that repeat the same product."
                : isAdmin
                  ? "Approved immediately: stock changes now."
                  : "Stock changes only after the Admin approves."
            }
          />
        </div>
      </aside>
    </form>
  );
}
