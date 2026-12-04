"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveEntryAction } from "@/app/(dashboard)/entries/actions";
import { Field, FormFooter, inputCls } from "@/components/entries/form-kit";
import { ReceiptInput } from "@/components/entries/receipt-input";

export interface ExpenseFormValues {
  date: string;
  categoryId: string;
  amount: string;
  method: "CASH" | "BANK" | "MOBILE";
  paidBy: string;
  payee: string;
  receiptUrl: string;
  note: string;
}

export function ExpenseForm({
  initial,
  categories,
  currency,
  editId,
  isAdmin,
}: {
  initial: ExpenseFormValues;
  categories: Array<{ id: string; name: string }>;
  currency: string;
  editId?: string;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<ExpenseFormValues>) => setV((cur) => ({ ...cur, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await saveEntryAction("EXPENSE", v, editId);
      if (!res.ok || !res.id) {
        setError(res.error ?? "Could not save.");
        return;
      }
      router.push(`/expenses/${res.id}`);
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
        <Field label="Date *">
          <input type="date" required value={v.date} onChange={(e) => set({ date: e.target.value })} className={inputCls} />
        </Field>
        <Field label="Category *">
          <select required value={v.categoryId} onChange={(e) => set({ categoryId: e.target.value })} className={inputCls}>
            <option value="">Choose…</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={`Amount (${currency}) *`}>
          <input required inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} className={inputCls} />
        </Field>
        <Field label="Paid from">
          <select value={v.method} onChange={(e) => set({ method: e.target.value as ExpenseFormValues["method"] })} className={inputCls}>
            <option value="CASH">Cash</option>
            <option value="BANK">Bank</option>
            <option value="MOBILE">Mobile banking</option>
          </select>
        </Field>
        <Field label="Paid to (payee)">
          <input value={v.payee} onChange={(e) => set({ payee: e.target.value })} className={inputCls} />
        </Field>
        <Field label="Paid by (staff)">
          <input value={v.paidBy} onChange={(e) => set({ paidBy: e.target.value })} className={inputCls} />
        </Field>
        <Field label="Receipt" hint="Upload a photo or PDF (max 3 MB), or paste an https:// link" className="sm:col-span-2">
          <ReceiptInput value={v.receiptUrl} onChange={(receiptUrl) => set({ receiptUrl })} />
        </Field>
        <Field label="Note" className="sm:col-span-2">
          <textarea rows={2} value={v.note} onChange={(e) => set({ note: e.target.value })} className={inputCls} />
        </Field>
      </div>
      <FormFooter
        busy={busy}
        error={error}
        label={editId ? "Resubmit for approval" : isAdmin ? "Save and approve" : "Submit for approval"}
        note="Expenses count in profit and cash only after approval."
      />
    </form>
  );
}
