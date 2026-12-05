"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Plus, X } from "lucide-react";
import { createExpenseCategoryAction, saveEntryAction } from "@/app/(dashboard)/entries/actions";
import { Field, inputCls, leaveForm } from "@/components/entries/form-kit";
import { MethodPicker } from "@/components/entries/form-steps";
import { ReceiptInput } from "@/components/entries/receipt-input";
import { DatePicker } from "@/components/ui/date-picker";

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

/**
 * The expense form. In the pop-up on the Expenses page it calls onSaved/onCancel; on the
 * "fix and resubmit" page (no callbacks) it goes to the saved expense.
 */
export function ExpenseForm({
  initial,
  categories: initialCategories,
  currency,
  editId,
  isAdmin,
  canAddCategory = false,
  onSaved,
  onCancel,
}: {
  initial: ExpenseFormValues;
  categories: Array<{ id: string; name: string }>;
  currency: string;
  editId?: string;
  isAdmin: boolean;
  /** The Admin may add a category right here. */
  canAddCategory?: boolean;
  onSaved?: (id: string) => void;
  onCancel?: () => void;
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [categories, setCategories] = useState(initialCategories);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newCat, setNewCat] = useState("");
  const [catBusy, setCatBusy] = useState(false);
  const set = (patch: Partial<ExpenseFormValues>) => setV((cur) => ({ ...cur, ...patch }));
  const ready = Boolean(v.date && v.categoryId && Number(v.amount) > 0);

  async function addCategory() {
    const name = newCat.trim();
    if (name.length < 2) return setError("Category name must be at least 2 characters.");
    setCatBusy(true);
    setError(null);
    try {
      const res = await createExpenseCategoryAction(name);
      if (!res.ok || !res.id) return setError(res.error ?? "Could not add the category.");
      const id = res.id;
      setCategories((cur) => (cur.some((c) => c.id === id) ? cur : [...cur, { id, name }].sort((a, b) => a.name.localeCompare(b.name))));
      set({ categoryId: id });
      setNewCat("");
      setAdding(false);
    } finally {
      setCatBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!v.categoryId) return setError("Choose a category.");
    setBusy(true);
    setError(null);
    try {
      const res = await saveEntryAction("EXPENSE", v, editId);
      if (!res.ok || !res.id) {
        setError(res.error ?? "Could not save.");
        return;
      }
      if (onSaved) onSaved(res.id);
      else router.push(`/expenses/${res.id}`);
      router.refresh();
    } catch {
      setError("Request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
        {/* Amount + date */}
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_200px]">
          <Field label={`Amount (${currency}) *`}>
            <input
              required
              autoFocus
              inputMode="decimal"
              value={v.amount}
              onChange={(e) => set({ amount: e.target.value })}
              placeholder="0.00"
              className={`${inputCls} py-2.5 text-xl font-semibold tabular-nums`}
            />
          </Field>
          <Field label="Date *">
            <DatePicker required value={v.date} onChange={(date) => set({ date })} className={`${inputCls} py-2.5`} />
          </Field>
        </div>

        {/* Category */}
        <div>
          <p className="mb-1.5 text-xs font-medium text-slate-700">Category *</p>
          <div className="flex flex-wrap gap-2">
            {categories.map((c) => {
              const on = v.categoryId === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => set({ categoryId: c.id })}
                  className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-sm font-medium transition ${
                    on ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  {on && <Check className="h-3.5 w-3.5" />}
                  {c.name}
                </button>
              );
            })}
            {canAddCategory && !adding && (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-500 hover:border-indigo-300 hover:text-indigo-700"
              >
                <Plus className="h-3.5 w-3.5" /> New
              </button>
            )}
          </div>
          {categories.length === 0 && !canAddCategory && <p className="mt-1 text-xs text-amber-700">No categories yet. Ask the Admin to add one.</p>}
          {adding && (
            <div className="mt-2 flex max-w-md items-center gap-2">
              <input
                autoFocus
                value={newCat}
                onChange={(e) => setNewCat(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void addCategory();
                  }
                }}
                placeholder="e.g. Electricity"
                className={inputCls}
              />
              <button
                type="button"
                disabled={catBusy || !newCat.trim()}
                onClick={addCategory}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-700 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50"
              >
                {catBusy && <Loader2 className="h-4 w-4 animate-spin" />} Add
              </button>
              <button type="button" onClick={() => setAdding(false)} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Cancel new category">
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>

        <Field label="Paid from">
          <MethodPicker value={v.method} onChange={(method) => set({ method })} />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Paid to">
            <input value={v.payee} onChange={(e) => set({ payee: e.target.value })} placeholder="e.g. landlord, electricity office" className={inputCls} />
          </Field>
          <Field label="Paid by (staff)">
            <input value={v.paidBy} onChange={(e) => set({ paidBy: e.target.value })} placeholder="Who handed over the money" className={inputCls} />
          </Field>
        </div>

        <Field label="Receipt" hint="Photo or PDF (max 3 MB), or paste an https:// link">
          <ReceiptInput value={v.receiptUrl} onChange={(receiptUrl) => set({ receiptUrl })} />
        </Field>

        <Field label="Note">
          <textarea rows={2} value={v.note} onChange={(e) => set({ note: e.target.value })} placeholder="Optional" className={inputCls} />
        </Field>
      </div>

      <div className="border-t border-slate-100 bg-slate-50/60 px-6 py-4">
        {error && <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-500">{isAdmin ? "Approved immediately." : "Counts in profit and cash after the Admin approves."}</p>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel ?? leaveForm}
              className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !ready}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {busy ? "Saving..." : editId ? "Resubmit for approval" : isAdmin ? "Save expense" : "Submit for approval"}
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}
