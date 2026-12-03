"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { saveEntryAction } from "@/app/(dashboard)/entries/actions";
import { Field, FormFooter, formatPiecesLabel, inputCls, money, previewPieces, type Unit } from "@/components/entries/form-kit";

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
}: {
  saleId: string;
  invoiceNo: string;
  saleLines: ReturnSaleLine[];
  initial: ReturnFormValues;
  editId?: string;
  isAdmin: boolean;
  currency: string;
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
        const r = previewPieces(l.quantity, l.unit, s.unitsPerBox, s.sqftPerBox);
        if (r.pieces !== undefined && r.pieces > s.returnablePieces) return { error: `Only ${formatPiecesLabel(s.returnablePieces, s.unitsPerBox)} can be returned` };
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
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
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
              return (
                <tr key={s.saleItemId}>
                  <td className="px-3 py-2.5 align-top">
                    <span className="font-mono text-xs font-semibold">{s.sku}</span>
                    <span className="block text-xs text-slate-500">
                      {s.productName}
                      {s.batch ? ` · batch ${s.batch}` : ""}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right align-top tabular-nums">{formatPiecesLabel(s.soldPieces, s.unitsPerBox)}</td>
                  <td className="px-3 py-2.5 text-right align-top tabular-nums">{formatPiecesLabel(s.returnablePieces, s.unitsPerBox)}</td>
                  <td className="px-3 py-2.5 align-top">
                    <div className="flex gap-2">
                      <input
                        inputMode="decimal"
                        value={l.quantity}
                        disabled={s.returnablePieces <= 0}
                        onChange={(e) => setLine(idx, { quantity: e.target.value })}
                        className={`${inputCls} w-24`}
                        placeholder="0"
                      />
                      <select value={l.unit} onChange={(e) => setLine(idx, { unit: e.target.value as Unit })} className={`${inputCls} w-24`}>
                        <option value="BOX">Box</option>
                        <option value="PIECE">Piece</option>
                        <option value="SQFT">Sq ft</option>
                      </select>
                    </div>
                    {pv.error ? (
                      <p className="mt-1 text-xs text-red-700">{pv.error}</p>
                    ) : pv.pieces ? (
                      <p className="mt-1 text-xs text-slate-500">= {formatPiecesLabel(pv.pieces, s.unitsPerBox)}</p>
                    ) : null}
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
          <input type="date" required value={v.date} onChange={(e) => set({ date: e.target.value })} className={inputCls} />
        </Field>
        <Field label="Refund *">
          <select value={v.refundType} onChange={(e) => set({ refundType: e.target.value as ReturnFormValues["refundType"] })} className={inputCls}>
            <option value="REDUCE_DUE">Reduce customer due</option>
            <option value="CASH_REFUND">Cash refund</option>
            <option value="CREDIT_NOTE">Credit note</option>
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
