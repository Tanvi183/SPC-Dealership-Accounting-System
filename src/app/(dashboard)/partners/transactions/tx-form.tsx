"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveEntryAction } from "@/app/(dashboard)/entries/actions";
import { Field, FormFooter, inputCls } from "@/components/entries/form-kit";
import { DatePicker } from "@/components/ui/date-picker";

export interface PartnerTxValues {
  date: string;
  partnerId: string;
  type: "CAPITAL_IN" | "WITHDRAWAL" | "DIVIDEND";
  amount: string;
  method: "CASH" | "BANK" | "MOBILE";
  note: string;
}

export function PartnerTxForm({
  initial,
  partners,
  currency,
  editId,
}: {
  initial: PartnerTxValues;
  partners: Array<{ id: string; name: string }>;
  currency: string;
  editId?: string;
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<PartnerTxValues>) => setV((cur) => ({ ...cur, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await saveEntryAction("PARTNER_TRANSACTION", v, editId);
      if (!res.ok || !res.id) {
        setError(res.error ?? "Could not save.");
        return;
      }
      router.push(`/partners/transactions/${res.id}`);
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
          <DatePicker required value={v.date} onChange={(date) => set({ date })} className={inputCls} />
        </Field>
        <Field label="Partner *">
          <select required value={v.partnerId} onChange={(e) => set({ partnerId: e.target.value })} className={inputCls}>
            <option value="">Choose…</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Type *">
          <select value={v.type} onChange={(e) => set({ type: e.target.value as PartnerTxValues["type"] })} className={inputCls}>
            <option value="CAPITAL_IN">Capital in</option>
            <option value="WITHDRAWAL">Withdrawal</option>
            <option value="DIVIDEND">Dividend</option>
          </select>
        </Field>
        <Field label={`Amount (${currency}) *`}>
          <input required inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} className={inputCls} />
        </Field>
        <Field label="Method">
          <select value={v.method} onChange={(e) => set({ method: e.target.value as PartnerTxValues["method"] })} className={inputCls}>
            <option value="CASH">Cash</option>
            <option value="BANK">Bank</option>
            <option value="MOBILE">Mobile banking</option>
          </select>
        </Field>
        <Field label="Note" className="sm:col-span-2">
          <textarea rows={2} value={v.note} onChange={(e) => set({ note: e.target.value })} className={inputCls} />
        </Field>
      </div>
      <FormFooter busy={busy} error={error} label={editId ? "Save" : "Save and approve"} />
    </form>
  );
}
