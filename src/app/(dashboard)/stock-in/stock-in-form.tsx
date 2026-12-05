"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { saveEntryAction } from "@/app/(dashboard)/entries/actions";
import {
  Field,
  FormFooter,
  LineEditor,
  SearchSelect,
  inputCls,
  lineAmount,
  money,
  newLine,
  serializeLines,
  type LineState,
  type Option,
} from "@/components/entries/form-kit";

export interface StockInFormValues {
  date: string;
  supplierId: string;
  supplierRef: string;
  transportCost: string;
  paidAmount: string;
  paymentMethod: "CASH" | "BANK" | "MOBILE";
  note: string;
  lines: LineState[];
}

export function StockInForm({
  initial,
  suppliers,
  currency,
  editId,
  isAdmin,
}: {
  initial: StockInFormValues;
  suppliers: Option[];
  currency: string;
  editId?: string;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState<StockInFormValues>(initial.lines.length ? initial : { ...initial, lines: [newLine()] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<StockInFormValues>) => setV((cur) => ({ ...cur, ...patch }));

  const goods = useMemo(() => v.lines.reduce((a, l) => a + (lineAmount(l) ?? 0), 0), [v.lines]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await saveEntryAction(
        "STOCK_IN",
        {
          date: v.date,
          supplierId: v.supplierId,
          supplierRef: v.supplierRef,
          transportCost: v.transportCost,
          paidAmount: v.paidAmount,
          paymentMethod: v.paymentMethod,
          note: v.note,
          lines: serializeLines("stock-in", v.lines),
        },
        editId
      );
      if (!res.ok || !res.id) {
        setError(res.error ?? "Could not save.");
        return;
      }
      router.push(`/stock-in/${res.id}`);
      router.refresh();
    } catch {
      setError("Request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Date *">
          <input type="date" required value={v.date} onChange={(e) => set({ date: e.target.value })} className={inputCls} />
        </Field>
        {suppliers.length === 1 ? (
          // One company: nothing to choose.
          <Field label="Company" className="lg:col-span-2">
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800">{suppliers[0]!.label}</p>
          </Field>
        ) : (
          <Field label="Supplier / factory *" className="lg:col-span-2">
            <SearchSelect options={suppliers} value={v.supplierId} onChange={(supplierId) => set({ supplierId })} placeholder="Search suppliers" />
          </Field>
        )}
        <Field label={suppliers.length === 1 ? "Company invoice no." : "Supplier invoice no."}>
          <input value={v.supplierRef} onChange={(e) => set({ supplierRef: e.target.value })} className={inputCls} />
        </Field>
      </div>

      <LineEditor mode="stock-in" lines={v.lines} onChange={(lines) => set({ lines })} currency={currency} />

      <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-2 lg:grid-cols-4">
        <Field label={`Transport / unloading (${currency})`} hint="Added to landed cost">
          <input inputMode="decimal" value={v.transportCost} onChange={(e) => set({ transportCost: e.target.value })} placeholder="0" className={inputCls} />
        </Field>
        <Field label={`Paid ${suppliers.length === 1 ? "to company" : "to supplier"} now (${currency})`} hint="The rest is added to what you owe">
          <input inputMode="decimal" value={v.paidAmount} onChange={(e) => set({ paidAmount: e.target.value })} placeholder="0" className={inputCls} />
        </Field>
        <Field label="Paid by">
          <select value={v.paymentMethod} onChange={(e) => set({ paymentMethod: e.target.value as StockInFormValues["paymentMethod"] })} className={inputCls}>
            <option value="CASH">Cash</option>
            <option value="BANK">Bank</option>
            <option value="MOBILE">Mobile banking</option>
          </select>
        </Field>
        <div className="rounded-lg bg-slate-50 p-3 text-sm">
          <p className="flex justify-between"><span>Goods</span><span className="tabular-nums">{money(goods)}</span></p>
          <p className="flex justify-between"><span>Payable</span><span className="font-semibold tabular-nums">{money(goods - (Number(v.paidAmount) || 0))}</span></p>
        </div>
        <Field label="Note" className="sm:col-span-2 lg:col-span-4">
          <textarea rows={2} value={v.note} onChange={(e) => set({ note: e.target.value })} className={inputCls} />
        </Field>
      </div>

      <FormFooter
        busy={busy}
        error={error}
        label={editId ? "Resubmit for approval" : isAdmin ? "Save and approve" : "Submit for approval"}
        note={isAdmin ? "Admin entries are approved immediately: stock increases now." : "Stock changes only after the Admin approves."}
      />
    </form>
  );
}
