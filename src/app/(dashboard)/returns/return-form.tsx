"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { saveEntryAction } from "@/app/(dashboard)/entries/actions";
import { Field, FormFooter, formatPiecesLabel, inputCls, money, previewPieces, sqftFor, sqftLabel, type Unit } from "@/components/entries/form-kit";
import { DatePicker } from "@/components/ui/date-picker";

export interface ReturnSaleLine {
  saleItemId: string;
  sku: string;
  productName: string;
  batch: string;
  unitsPerBox: number;
  sqftPerBox: number;
  soldPieces: number;
  returnablePieces: number;
  /** Sale line value per piece, after discount. */
  valuePerPiece: number;
}

export interface ReturnLineState {
  saleItemId: string;
  unit: Unit;
  quantity: string;
  condition: "GOOD" | "DAMAGED";
}

export interface ReturnFormValues {
  date: string;
  refundType: "REDUCE_DUE" | "CASH_REFUND" | "CREDIT_NOTE";
  paymentMethod: "CASH" | "BANK" | "MOBILE";
  reason: string;
  note: string;
  lines: ReturnLineState[];
}

export function ReturnForm({
  saleId,
  invoiceNo,
  saleLines,
  initial,
  editId,
  isAdmin,
  currency,
  cashOnly = false,
}: {
  saleId: string;
  invoiceNo: string;
  saleLines: ReturnSaleLine[];
  initial: ReturnFormValues;
  editId?: string;
  isAdmin: boolean;
  currency: string;
  /** Retail (walk-in) sale: only a cash refund is possible. */
  cashOnly?: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState<ReturnFormValues>(() => {
    const byId = new Map(initial.lines.map((l) => [l.saleItemId, l]));
    return {
      ...initial,
      lines: saleLines.map((s) => byId.get(s.saleItemId) ?? { saleItemId: s.saleItemId, unit: "PIECE", quantity: "", condition: "GOOD" }),
    };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<ReturnFormValues>) => setV((cur) => ({ ...cur, ...patch }));
  const setLine = (idx: number, patch: Partial<ReturnLineState>) =>
    setV((cur) => ({ ...cur, lines: cur.lines.map((l, i) => (i === idx ? { ...l, ...patch } : l)) }));

  const previews = useMemo(
    () =>
      v.lines.map((l, idx) => {
        const s = saleLines[idx];
        if (!l.quantity.trim()) return { pieces: 0 };
        const r = previewPieces(l.quantity);
        if (r.pieces !== undefined && r.pieces > s.returnablePieces) return { error: `Only ${formatPiecesLabel(s.returnablePieces)} can be returned` };
        return r;
      }),
    [v.lines, saleLines]
  );
  const total = previews.reduce((a, p, idx) => a + (p.pieces ?? 0) * saleLines[idx].valuePerPiece, 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const lines = v.lines.filter((l) => l.quantity.trim() !== "" && Number(l.quantity) !== 0);
      const res = await saveEntryAction(
        "SALE_RETURN",
        { date: v.date, saleId, refundType: v.refundType, paymentMethod: v.paymentMethod, reason: v.reason, note: v.note, lines },
        editId
      );
      if (!res.ok || !res.id) {
        setError(res.error ?? "Could not save.");
        return;
      }
      router.push(`/returns/${res.id}`);
      router.refresh();
    } catch {
      setError("Request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <p className="text-sm text-slate-600">
        Invoice <span className="font-mono font-semibold">{invoiceNo}</span>. Enter a quantity only on the lines being returned.
      </p>
      <div className="relative overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
            <tr>
              <th className="px-3 py-2.5">Product</th>
              <th className="px-3 py-2.5 text-right">Sold</th>
              <th className="px-3 py-2.5 text-right">Can return</th>
              <th className="px-3 py-2.5">Return quantity</th>
              <th className="px-3 py-2.5">Condition</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {saleLines.map((s, idx) => {
              const l = v.lines[idx];
              const pv = previews[idx];
              // Sq ft per box of 1 means the product has no sq ft size.
              const sq = (pcs: number) =>
                s.sqftPerBox !== 1 && s.unitsPerBox > 0 ? (
                  <span className="block text-xs font-semibold text-indigo-700">{sqftLabel(sqftFor(s, pcs))}</span>
                ) : null;
              return (
                <tr key={s.saleItemId}>
                  <td className="px-3 py-2.5 align-top">
                    <span className="font-mono text-xs font-semibold">{s.sku}</span>
                    <span className="block text-xs text-slate-500">
                      {s.productName}
                      {s.batch ? ` · batch ${s.batch}` : ""}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right align-top tabular-nums">
                    {formatPiecesLabel(s.soldPieces)}
                    {sq(s.soldPieces)}
                  </td>
                  <td className="px-3 py-2.5 text-right align-top tabular-nums">
                    {formatPiecesLabel(s.returnablePieces)}
                    {sq(s.returnablePieces)}
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <input
                      inputMode="numeric"
                      value={l.quantity}
                      disabled={s.returnablePieces <= 0}
                      onChange={(e) => setLine(idx, { quantity: e.target.value })}
                      className={`${inputCls} w-28`}
                      placeholder="pieces"
                      aria-label={`Pieces to return for ${s.sku}`}
                    />
                    {pv.error ? <p className="mt-1 text-xs text-red-700">{pv.error}</p> : pv.pieces ? <span className="mt-1 block">{sq(pv.pieces)}</span> : null}
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <select value={l.condition} onChange={(e) => setLine(idx, { condition: e.target.value as "GOOD" | "DAMAGED" })} className={inputCls}>
                      <option value="GOOD">Good (back to stock)</option>
                      <option value="DAMAGED">Damaged (written off)</option>
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Date *">
          <DatePicker required value={v.date} onChange={(date) => set({ date })} className={inputCls} />
        </Field>
        <Field label="Refund *">
          <select value={v.refundType} onChange={(e) => set({ refundType: e.target.value as ReturnFormValues["refundType"] })} className={inputCls}>
            {!cashOnly && <option value="REDUCE_DUE">Reduce customer due</option>}
            <option value="CASH_REFUND">Cash refund</option>
            {!cashOnly && <option value="CREDIT_NOTE">Credit note</option>}
          </select>
        </Field>
        {v.refundType === "CASH_REFUND" && (
          <Field label="Refunded by">
            <select value={v.paymentMethod} onChange={(e) => set({ paymentMethod: e.target.value as ReturnFormValues["paymentMethod"] })} className={inputCls}>
              <option value="CASH">Cash</option>
              <option value="BANK">Bank</option>
              <option value="MOBILE">Mobile banking</option>
            </select>
          </Field>
        )}
        <div className="rounded-lg bg-slate-50 p-3 text-sm">
          <p className="flex justify-between">
            <span>Return value</span>
            <span className="font-semibold tabular-nums">
              {money(total)} {currency}
            </span>
          </p>
        </div>
        <Field label="Reason *" className="sm:col-span-2">
          <input required value={v.reason} onChange={(e) => set({ reason: e.target.value })} className={inputCls} placeholder="e.g. broken in transport" />
        </Field>
        <Field label="Note" className="sm:col-span-2">
          <input value={v.note} onChange={(e) => set({ note: e.target.value })} className={inputCls} />
        </Field>
      </div>

      <FormFooter
        busy={busy}
        error={error}
        label={editId ? "Resubmit for approval" : isAdmin ? "Save and approve" : "Submit for approval"}
        note="Stock and the customer's balance change only when the return is approved."
      />
    </form>
  );
}
