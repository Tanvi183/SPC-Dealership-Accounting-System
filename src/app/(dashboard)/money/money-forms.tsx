"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Loader2, PiggyBank, Trash2 } from "lucide-react";
import { Field, inputCls } from "@/components/entries/form-kit";
import { DatePicker } from "@/components/ui/date-picker";
import { useConfirm } from "@/components/confirm-dialog";
import { addInvestmentAction, addTransferAction, deleteMoneyEntryAction } from "./actions";

type Method = "CASH" | "BANK" | "MOBILE";
const METHODS: Array<[Method, string]> = [
  ["BANK", "Bank"],
  ["CASH", "Cash"],
  ["MOBILE", "Mobile banking"],
];

const card = "scroll-mt-24 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs";
const submitCls =
  "inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50";

function useSubmit(run: () => Promise<{ ok: boolean; error?: string }>, reset: () => void) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      const res = await run();
      if (!res.ok) {
        setError(res.error ?? "Could not save.");
        return;
      }
      reset();
      setDone(true);
      router.refresh();
    } catch {
      setError("Request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, done, submit };
}

export function InvestmentForm({ today, currency }: { today: string; currency: string }) {
  const blank = { date: today, amount: "", toMethod: "BANK" as Method, note: "" };
  const [v, setV] = useState(blank);
  const { busy, error, done, submit } = useSubmit(() => addInvestmentAction(v), () => setV(blank));
  return (
    <form id="invest" onSubmit={submit} className={card}>
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
        <PiggyBank className="h-4 w-4 text-emerald-600" /> Add investment
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Date *">
          <DatePicker required value={v.date} onChange={(date) => setV({ ...v, date })} className={inputCls} />
        </Field>
        <Field label={`Amount (${currency}) *`}>
          <input required inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} className={inputCls} />
        </Field>
        <Field label="Put into *">
          <select value={v.toMethod} onChange={(e) => setV({ ...v, toMethod: e.target.value as Method })} className={inputCls}>
            {METHODS.map(([m, l]) => (
              <option key={m} value={m}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Note">
          <input value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="e.g. Starting capital" className={inputCls} />
        </Field>
      </div>
      <Footer busy={busy} error={error} done={done && "Investment added."} label="Add investment" />
    </form>
  );
}

export function TransferForm({ today, currency }: { today: string; currency: string }) {
  const blank = { date: today, amount: "", fromMethod: "CASH" as Method, toMethod: "BANK" as Method, note: "" };
  const [v, setV] = useState(blank);
  const { busy, error, done, submit } = useSubmit(() => addTransferAction(v), () => setV(blank));
  return (
    <form id="transfer" onSubmit={submit} className={card}>
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
        <ArrowRightLeft className="h-4 w-4 text-indigo-600" /> Move money (e.g. cash into bank)
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="From *">
          <select value={v.fromMethod} onChange={(e) => setV({ ...v, fromMethod: e.target.value as Method })} className={inputCls}>
            {METHODS.map(([m, l]) => (
              <option key={m} value={m}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="To *">
          <select value={v.toMethod} onChange={(e) => setV({ ...v, toMethod: e.target.value as Method })} className={inputCls}>
            {METHODS.map(([m, l]) => (
              <option key={m} value={m}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Date *">
          <DatePicker required value={v.date} onChange={(date) => setV({ ...v, date })} className={inputCls} />
        </Field>
        <Field label={`Amount (${currency}) *`}>
          <input required inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} className={inputCls} />
        </Field>
        <Field label="Note" className="sm:col-span-2">
          <input value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="e.g. Deposit slip no." className={inputCls} />
        </Field>
      </div>
      <Footer busy={busy} error={error} done={done && "Money moved."} label="Move money" />
    </form>
  );
}

function Footer({ busy, error, done, label }: { busy: boolean; error: string | null; done: string | false; label: string }) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <button type="submit" disabled={busy} className={submitCls}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        {label}
      </button>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {done && !error && <p className="text-sm text-emerald-700">{done}</p>}
    </div>
  );
}

export function DeleteMoneyEntryButton({ id, label }: { id: string; label: string }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  async function remove() {
    const ok = await confirm({
      title: "Delete this entry?",
      text: `${label}. The balances change back as if it never happened. A copy stays in the audit log.`,
      confirmText: "Yes, delete",
      cancelText: "Keep it",
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    const res = await deleteMoneyEntryAction(id);
    setBusy(false);
    if (!res.ok) {
      await confirm({ title: "Could not delete", text: res.error ?? "Try again.", confirmText: "OK", cancelText: "Close", tone: "warning" });
      return;
    }
    router.refresh();
  }
  return (
    <button
      type="button"
      onClick={remove}
      disabled={busy}
      aria-label="Delete"
      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
    </button>
  );
}
