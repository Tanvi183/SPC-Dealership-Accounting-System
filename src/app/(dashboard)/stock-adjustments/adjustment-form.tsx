"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveEntryAction } from "@/app/(dashboard)/entries/actions";
import { Field, FormFooter, LineEditor, inputCls, newLine, serializeLines, type LineState } from "@/components/entries/form-kit";
import { DatePicker } from "@/components/ui/date-picker";

export interface AdjustmentFormValues {
  date: string;
  reason: string;
  note: string;
  lines: LineState[];
}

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
  const [v, setV] = useState<AdjustmentFormValues>(initial.lines.length ? initial : { ...initial, lines: [newLine()] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<AdjustmentFormValues>) => setV((cur) => ({ ...cur, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await saveEntryAction(
        "STOCK_ADJUSTMENT",
        { date: v.date, reason: v.reason, note: v.note, lines: serializeLines("adjustment", v.lines) },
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
  const movable = v.lines.filter(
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

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-3">
        <Field label="Date *">
          <DatePicker required value={v.date} onChange={(date) => set({ date })} className={inputCls} />
        </Field>
        <Field label="Reason *" className="sm:col-span-2">
          <input required value={v.reason} onChange={(e) => set({ reason: e.target.value })} placeholder="e.g. 3 boxes broken while unloading" className={inputCls} />
        </Field>
      </div>
      <LineEditor mode="adjustment" lines={v.lines} onChange={(lines) => set({ lines })} currency={currency} />
      {movable.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
          <span>Broken but kept? Move {movable.length === 1 ? "this stock" : "these lines"} into Damaged instead of writing {movable.length === 1 ? "it" : "them"} off.</span>
          <button
            type="button"
            onClick={moveToDamaged}
            className="rounded-lg bg-indigo-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-800"
          >
            Move to Damaged
          </button>
        </div>
      ) : (
        <p className="text-xs text-slate-500">
          To move stock to Damaged, remove it from Sellable: a &quot;Move to Damaged&quot; button then adds the matching line.
        </p>
      )}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <Field label="Note">
          <textarea rows={2} value={v.note} onChange={(e) => set({ note: e.target.value })} className={inputCls} />
        </Field>
      </div>
      <FormFooter
        busy={busy}
        error={error}
        label={editId ? "Resubmit for approval" : isAdmin ? "Save and approve" : "Submit for approval"}
        note="Stock changes only when the adjustment is approved."
      />
    </form>
  );
}
