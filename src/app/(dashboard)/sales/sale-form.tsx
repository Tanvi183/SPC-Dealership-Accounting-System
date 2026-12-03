"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { UserPlus } from "lucide-react";
import { createPartyAction, saveEntryAction } from "@/app/(dashboard)/entries/actions";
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

export interface SaleFormValues {
  date: string;
  customerId: string;
  paidAmount: string;
  paymentMethod: "CASH" | "BANK" | "MOBILE";
  note: string;
  lines: LineState[];
}

export function SaleForm({
  initial,
  customers: initialCustomers,
  currency,
  editId,
  isAdmin,
}: {
  initial: SaleFormValues;
  customers: Option[];
  currency: string;
  editId?: string;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState<SaleFormValues>(initial.lines.length ? initial : { ...initial, lines: [newLine()] });
  const [customers, setCustomers] = useState(initialCustomers);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ name: "", phone: "", address: "" });
  const set = (patch: Partial<SaleFormValues>) => setV((cur) => ({ ...cur, ...patch }));

  const total = useMemo(() => v.lines.reduce((a, l) => a + (lineAmount(l) ?? 0), 0), [v.lines]);

  async function addCustomer() {
    setError(null);
    const res = await createPartyAction("customer", newCustomer);
    if (!res.ok || !res.id) {
      setError(res.error ?? "Could not add the customer.");
      return;
    }
    setCustomers((cur) => [{ value: res.id!, label: res.name ?? newCustomer.name, hint: newCustomer.phone || undefined }, ...cur]);
    set({ customerId: res.id });
    setAdding(false);
    setNewCustomer({ name: "", phone: "", address: "" });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await saveEntryAction(
        "SALE",
        {
          date: v.date,
          customerId: v.customerId,
          paidAmount: v.paidAmount,
          paymentMethod: v.paymentMethod,
          note: v.note,
          lines: serializeLines("sale", v.lines),
        },
        editId
      );
      if (!res.ok || !res.id) {
        setError(res.error ?? "Could not save.");
        return;
      }
      router.push(`/sales/${res.id}`);
      router.refresh();
    } catch {
      setError("Request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Date *">
          <input type="date" required value={v.date} onChange={(e) => set({ date: e.target.value })} className={inputCls} />
        </Field>
        <Field label="Customer *" className="lg:col-span-2">
          <SearchSelect options={customers} value={v.customerId} onChange={(customerId) => set({ customerId })} placeholder="Search customers" />
          <button type="button" onClick={() => setAdding((a) => !a)} className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:underline">
            <UserPlus className="h-3.5 w-3.5" /> New customer
          </button>
        </Field>
        {adding && (
          <div className="grid gap-3 rounded-lg border border-indigo-100 bg-indigo-50/50 p-3 sm:col-span-2 sm:grid-cols-3 lg:col-span-3">
            <Field label="Name *">
              <input value={newCustomer.name} onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Phone">
              <input value={newCustomer.phone} onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Address">
              <input value={newCustomer.address} onChange={(e) => setNewCustomer({ ...newCustomer, address: e.target.value })} className={inputCls} />
            </Field>
            <div className="sm:col-span-3">
              <button type="button" onClick={addCustomer} className="rounded-lg bg-indigo-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-800">
                Add customer
              </button>
            </div>
          </div>
        )}
      </div>

      <LineEditor mode="sale" lines={v.lines} onChange={(lines) => set({ lines })} currency={currency} />

      <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-2 lg:grid-cols-4">
        <Field label={`Received now (${currency})`} hint="Full, part or nothing; the rest is due">
          <input inputMode="decimal" value={v.paidAmount} onChange={(e) => set({ paidAmount: e.target.value })} placeholder="0" className={inputCls} />
        </Field>
        <Field label="Received by">
          <select value={v.paymentMethod} onChange={(e) => set({ paymentMethod: e.target.value as SaleFormValues["paymentMethod"] })} className={inputCls}>
            <option value="CASH">Cash</option>
            <option value="BANK">Bank</option>
            <option value="MOBILE">Mobile banking</option>
          </select>
        </Field>
        <div className="rounded-lg bg-slate-50 p-3 text-sm sm:col-span-2">
          <p className="flex justify-between"><span>Invoice total</span><span className="font-semibold tabular-nums">{money(total)}</span></p>
          <p className="flex justify-between"><span>Due</span><span className="tabular-nums">{money(total - (Number(v.paidAmount) || 0))}</span></p>
          <button type="button" onClick={() => set({ paidAmount: total.toFixed(2) })} className="mt-1 text-xs font-medium text-indigo-700 hover:underline">
            Paid in full
          </button>
        </div>
        <Field label="Note" className="sm:col-span-2 lg:col-span-4">
          <textarea rows={2} value={v.note} onChange={(e) => set({ note: e.target.value })} className={inputCls} />
        </Field>
      </div>

      <FormFooter
        busy={busy}
        error={error}
        label={editId ? "Resubmit for approval" : isAdmin ? "Save and approve" : "Submit for approval"}
        note={isAdmin ? "Admin sales are approved immediately: invoice number and stock now." : "Stock and dues change only after the Admin approves."}
      />
    </form>
  );
}
