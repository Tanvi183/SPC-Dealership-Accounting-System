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
      <p className="text-xs text-slate-500">
        To move stock to damaged: add one line that removes it from Sellable and one that adds it to Damaged.
      </p>
      <LineEditor mode="adjustment" lines={v.lines} onChange={(lines) => set({ lines })} currency={currency} />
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
