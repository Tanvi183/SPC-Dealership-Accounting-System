"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CheckCircle2, Plus, X } from "lucide-react";
import { ExpenseForm, type ExpenseFormValues } from "./expense-form";

/** "New expense" button that opens the expense form in a pop-up on the Expenses page. */
export function NewExpenseDialog({
  today,
  categories,
  currency,
  isAdmin,
  canAddCategory,
  autoOpen = false,
}: {
  today: string;
  categories: Array<{ id: string; name: string }>;
  currency: string;
  isAdmin: boolean;
  canAddCategory: boolean;
  /** Opened from a link (?new=1), e.g. the top bar's New menu. */
  autoOpen?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpenState] = useState(autoOpen);
  // Closing drops ?new=1 so a refresh does not reopen it.
  const setOpen = useCallback(
    (next: boolean) => {
      setOpenState(next);
      if (!next && autoOpen) router.replace(pathname, { scroll: false });
    },
    [autoOpen, pathname, router]
  );
  // A fresh form each time it opens.
  const [round, setRound] = useState(0);
  const [saved, setSaved] = useState<string | null>(null);
  const initial: ExpenseFormValues = { date: today, categoryId: "", amount: "", method: "CASH", paidBy: "", payee: "", receiptUrl: "", note: "" };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(null), 4000);
    return () => clearTimeout(t);
  }, [saved]);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setRound((r) => r + 1);
          setOpen(true);
        }}
        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-slate-800"
      >
        <Plus className="h-4 w-4" /> New expense
      </button>

      {saved && (
        <div role="status" className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-medium text-white shadow-lg">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" /> {saved}
        </div>
      )}

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/50 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-expense-title"
          onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}
        >
          <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-left shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4">
              <div>
                <h2 id="new-expense-title" className="text-lg font-bold text-slate-900">
                  New expense
                </h2>
                <p className="mt-0.5 text-sm text-slate-500">Rent, salary, transport, bills: any money paid out of the business.</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>
            <ExpenseForm
              key={round}
              initial={initial}
              categories={categories}
              currency={currency}
              isAdmin={isAdmin}
              canAddCategory={canAddCategory}
              onCancel={() => setOpen(false)}
              onSaved={() => {
                setOpen(false);
                setSaved(isAdmin ? "Expense saved." : "Expense sent for approval.");
              }}
            />
          </div>
        </div>
      )}
    </>
  );
}
