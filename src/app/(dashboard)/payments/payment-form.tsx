"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveEntryAction } from "@/app/(dashboard)/entries/actions";
import { Field, FormFooter, SearchSelect, inputCls, type Option } from "@/components/entries/form-kit";

export interface PaymentFormValues {
  date: string;
  type: "CUSTOMER_IN" | "SUPPLIER_OUT";
  partyId: string;
  saleId: string;
  amount: string;
  method: "CASH" | "BANK" | "MOBILE";
  reference: string;
  note: string;
}

export function PaymentForm({
  initial,
  customers,
  suppliers,
  invoices,
  currency,
  editId,
  isAdmin,
}: {
  initial: PaymentFormValues;
  /** hint carries the current due where the viewer may see it. */
  customers: Option[];
  suppliers: Option[];
  /** Approved invoices per customer id (only those with a due). */
  invoices: Record<string, Array<{ id: string; label: string }>>;
  currency: string;
  editId?: string;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<PaymentFormValues>) => setV((cur) => ({ ...cur, ...patch }));
  const isCustomer = v.type === "CUSTOMER_IN";
  const partyInvoices = isCustomer ? invoices[v.partyId] ?? [] : [];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await saveEntryAction("PAYMENT", { ...v, saleId: isCustomer ? v.saleId : "" }, editId);
      if (!res.ok || !res.id) {
        setError(res.error ?? "Could not save.");
        return;
      }
      router.push(`/payments/${res.id}`);
      router.refresh();
    } catch {
      setError("Request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-2">
        <Field label="Type *" className="sm:col-span-2">
          <div className="flex gap-2">
            {(
              [
                ["CUSTOMER_IN", "Received from customer"],
                ["SUPPLIER_OUT", suppliers.length === 1 ? "Paid to company" : "Paid to supplier"],
              ] as const
            ).map(([t, label]) => (
              <button
                key={t}
                type="button"
                onClick={() => set({ type: t, partyId: t === "SUPPLIER_OUT" && suppliers.length === 1 ? suppliers[0]!.value : "", saleId: "" })}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium ${v.type === t ? "bg-slate-900 text-white" : "border border-slate-300 text-slate-700"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Date *">
          <input type="date" required value={v.date} onChange={(e) => set({ date: e.target.value })} className={inputCls} />
        </Field>
        {!isCustomer && suppliers.length === 1 ? (
          <Field label="Company">
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800">{suppliers[0]!.label}</p>
          </Field>
        ) : (
          <Field label={isCustomer ? "Customer *" : "Supplier *"}>
            <SearchSelect
              options={isCustomer ? customers : suppliers}
              value={v.partyId}
              onChange={(partyId) => set({ partyId, saleId: "" })}
              placeholder={isCustomer ? "Search customers" : "Search suppliers"}
            />
          </Field>
        )}
        {isCustomer && (
          <Field label="Against invoice" hint="Optional; the payment reduces the customer's total due either way">
            <select value={v.saleId} onChange={(e) => set({ saleId: e.target.value })} className={inputCls}>
              <option value="">General payment</option>
              {partyInvoices.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.label}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={`Amount (${currency}) *`}>
          <input required inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} className={inputCls} />
        </Field>
        <Field label="Method">
          <select value={v.method} onChange={(e) => set({ method: e.target.value as PaymentFormValues["method"] })} className={inputCls}>
            <option value="CASH">Cash</option>
            <option value="BANK">Bank</option>
            <option value="MOBILE">Mobile banking</option>
          </select>
        </Field>
        <Field label="Reference" hint="Cheque, transaction or receipt no.">
          <input value={v.reference} onChange={(e) => set({ reference: e.target.value })} className={inputCls} />
        </Field>
        <Field label="Note" className="sm:col-span-2">
          <textarea rows={2} value={v.note} onChange={(e) => set({ note: e.target.value })} className={inputCls} />
        </Field>
      </div>
      <FormFooter
        busy={busy}
        error={error}
        label={editId ? "Resubmit for approval" : isAdmin ? "Save and approve" : "Submit for approval"}
        note="Balances and cash change only after approval."
      />
    </form>
  );
}
