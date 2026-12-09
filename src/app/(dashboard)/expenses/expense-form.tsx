"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Plus, X } from "lucide-react";
import { createExpenseCategoryAction, saveEntryAction } from "@/app/(dashboard)/entries/actions";
import { inputCls, leaveForm } from "@/components/entries/form-kit";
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

  const symbol = currency === "BDT" ? "৳" : currency;
  const amountNum = Number(v.amount.replace(/,/g, ""));
  const catName = categories.find((c) => c.id === v.categoryId)?.name;
  const methodName = { CASH: "Cash", BANK: "Bank", MOBILE: "Mobile banking" }[v.method];
  const label = "mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500";

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        {/* Phones: one column in a natural order. Wide screens: amount, date, receipt on the left; category, payee, note on the right. */}
        <div className="grid gap-x-8 gap-y-5 lg:grid-cols-2">
          <div className="lg:col-start-1 lg:row-start-1">
            <span className={label}>Amount *</span>
            <div className="flex items-center rounded-xl border border-slate-300 bg-white px-4 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/15">
              <span className="text-2xl font-semibold text-slate-400">{symbol}</span>
              <input
                required
                autoFocus
                inputMode="decimal"
                value={v.amount}
                onChange={(e) => set({ amount: e.target.value })}
                placeholder="0.00"
                aria-label={`Amount (${currency})`}
                className="w-full border-0 bg-transparent px-2 py-3 text-2xl font-bold tabular-nums text-slate-900 shadow-none outline-none ring-0 placeholder:text-slate-300 focus:outline-none focus:ring-0 focus-visible:outline-none"
              />
            </div>
          </div>
          <div className="lg:col-start-2 lg:row-start-1 lg:row-span-2">
            <span className={label}>Category *</span>
            <div className="flex flex-wrap gap-1.5">
              {categories.map((c) => {
                const on = v.categoryId === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set({ categoryId: c.id })}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[13px] font-medium transition ${
                      on ? "border-indigo-600 bg-indigo-600 text-white shadow-sm" : "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-white"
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
                  className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-300 px-2.5 py-1.5 text-[13px] font-medium text-slate-500 hover:border-indigo-300 hover:text-indigo-700"
                >
                  <Plus className="h-3.5 w-3.5" /> New
                </button>
              )}
            </div>
            {categories.length === 0 && !canAddCategory && <p className="mt-1 text-xs text-amber-700">No categories yet. Ask the Admin to add one.</p>}
            {adding && (
              <div className="mt-2 flex items-center gap-2">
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
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 lg:col-start-1 lg:row-start-2">
            <div>
              <span className={label}>Date *</span>
              <DatePicker required value={v.date} onChange={(date) => set({ date })} className={inputCls} />
            </div>
            <div>
              <span className={label}>Paid from</span>
              <MethodPicker value={v.method} onChange={(method) => set({ method })} />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:col-start-2 lg:row-start-3">
            <div>
              <span className={label}>Paid to</span>
              <input value={v.payee} onChange={(e) => set({ payee: e.target.value })} placeholder="e.g. landlord" className={inputCls} />
            </div>
            <div>
              <span className={label}>Paid by (staff)</span>
              <input value={v.paidBy} onChange={(e) => set({ paidBy: e.target.value })} placeholder="Who paid" className={inputCls} />
            </div>
          </div>
          <div className="lg:col-start-1 lg:row-start-3 lg:row-span-2">
            <span className={label}>Receipt</span>
            <ReceiptInput value={v.receiptUrl} onChange={(receiptUrl) => set({ receiptUrl })} />
            <p className="mt-1 text-xs text-slate-400">Photo or PDF (max 3 MB), or paste an https:// link</p>
          </div>
          <div className="lg:col-start-2 lg:row-start-4">
            <span className={label}>Note</span>
            <textarea rows={3} value={v.note} onChange={(e) => set({ note: e.target.value })} placeholder="Optional" className={`${inputCls} resize-none`} />
          </div>
        </div>
      </div>

      <div className="border-t border-slate-100 bg-slate-50/70 px-6 py-3.5">
        {error && <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 text-sm">
            {amountNum > 0 ? (
              <p className="truncate text-slate-700">
                <span className="font-bold tabular-nums text-slate-900">
                  {symbol}
                  {amountNum.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
                {catName ? ` · ${catName}` : " · choose a category"} · from {methodName}
              </p>
            ) : (
              <p className="text-slate-400">Enter an amount and choose a category.</p>
            )}
            <p className="text-xs text-slate-500">{isAdmin ? "Approved immediately." : "Counts in profit and cash after the Admin approves."}</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel ?? leaveForm}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !ready}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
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
