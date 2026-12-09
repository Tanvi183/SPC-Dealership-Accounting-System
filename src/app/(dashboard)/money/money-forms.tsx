"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Loader2, MinusCircle, PlusCircle, Trash2, Wallet } from "lucide-react";
import { Field, inputCls, money } from "@/components/entries/form-kit";
import { DatePicker } from "@/components/ui/date-picker";
import { useConfirm } from "@/components/confirm-dialog";
import { useToast } from "@/components/toast";
import { cn } from "@/lib/utils";
import { addInvestmentAction, addTransferAction, addWithdrawalAction, deleteMoneyEntryAction } from "./actions";

type Method = "CASH" | "BANK" | "MOBILE";
const METHODS: Array<[Method, string]> = [
  ["BANK", "Bank"],
  ["CASH", "Cash"],
  ["MOBILE", "Mobile banking"],
];
const NAME: Record<Method, string> = { BANK: "Bank", CASH: "Cash", MOBILE: "Mobile banking" };

const card = "scroll-mt-24 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs";

/** "1500" -> "৳1,500.00" style text for the confirm box; null when the amount is not a number > 0. */
function amountText(raw: string, currency: string): string | null {
  const n = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  return `${currency === "BDT" ? "৳" : `${currency} `}${money(n)}`;
}

/** Ask first (SweetAlert style), then save, then a toast with the outcome. */
function useConfirmedSave() {
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function run(opts: {
    title: string;
    text: string;
    confirmText: string;
    tone: "info" | "warning" | "danger";
    save: () => Promise<{ ok: boolean; error?: string }>;
    success: string;
    onDone?: () => void;
  }) {
    if (!(await confirm({ title: opts.title, text: opts.text, confirmText: opts.confirmText, cancelText: "Cancel", tone: opts.tone }))) return;
    setBusy(true);
    try {
      const res = await opts.save();
      if (!res.ok) {
        toast(res.error ?? "Could not save.", "error");
        return;
      }
      opts.onDone?.();
      toast(opts.success);
      router.refresh();
    } catch {
      toast("Request failed. Check your connection and try again.", "error");
    } finally {
      setBusy(false);
    }
  }
  return { busy, run, toast };
}

export function AddDeductForm({ today, currency }: { today: string; currency: string }) {
  const blank = { date: today, amount: "", method: "BANK" as Method, note: "" };
  const [mode, setMode] = useState<"add" | "deduct">("add");
  const [v, setV] = useState(blank);
  const { busy, run, toast } = useConfirmedSave();
  const add = mode === "add";

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const amt = amountText(v.amount, currency);
    if (!amt) return toast("Enter an amount greater than zero.", "error");
    const place = NAME[v.method];
    void run(
      add
        ? {
            title: `Add ${amt} to ${place}?`,
            text: `${place} balance and total investment go up by ${amt}.`,
            confirmText: "Yes, add",
            tone: "info",
            save: () => addInvestmentAction({ date: v.date, amount: v.amount, toMethod: v.method, note: v.note }),
            success: `${amt} added to ${place}.`,
            onDone: () => setV(blank),
          }
        : {
            title: `Deduct ${amt} from ${place}?`,
            text: `${place} balance and total investment go down by ${amt}.`,
            confirmText: "Yes, deduct",
            tone: "danger",
            save: () => addWithdrawalAction({ date: v.date, amount: v.amount, fromMethod: v.method, note: v.note }),
            success: `${amt} deducted from ${place}.`,
            onDone: () => setV(blank),
          }
    );
  }

  return (
    <form id="invest" onSubmit={submit} className={card}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Wallet className="h-4 w-4 text-emerald-600" /> Add or deduct money
        </h2>
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-sm font-semibold">
          <button
            type="button"
            onClick={() => setMode("add")}
            className={cn("rounded-md px-3 py-1.5", add ? "bg-emerald-600 text-white shadow-sm" : "text-slate-600 hover:text-slate-900")}
          >
            Add
          </button>
          <button
            type="button"
            onClick={() => setMode("deduct")}
            className={cn("rounded-md px-3 py-1.5", !add ? "bg-red-600 text-white shadow-sm" : "text-slate-600 hover:text-slate-900")}
          >
            Deduct
          </button>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Date *">
          <DatePicker required value={v.date} onChange={(date) => setV({ ...v, date })} className={inputCls} />
        </Field>
        <Field label={`Amount (${currency}) *`}>
          <input required inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} className={inputCls} />
        </Field>
        <Field label={add ? "Put into *" : "Take from *"}>
          <select value={v.method} onChange={(e) => setV({ ...v, method: e.target.value as Method })} className={inputCls}>
            {METHODS.map(([m, l]) => (
              <option key={m} value={m}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Note">
          <input
            value={v.note}
            onChange={(e) => setV({ ...v, note: e.target.value })}
            placeholder={add ? "e.g. Starting capital" : "e.g. Taken out by owner"}
            className={inputCls}
          />
        </Field>
      </div>
      <div className="mt-4">
        <button
          type="submit"
          disabled={busy}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-white transition disabled:opacity-50",
            add ? "bg-emerald-600 hover:bg-emerald-700" : "bg-red-600 hover:bg-red-700"
          )}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : add ? <PlusCircle className="h-4 w-4" /> : <MinusCircle className="h-4 w-4" />}
          {add ? "Add money" : "Deduct money"}
        </button>
      </div>
    </form>
  );
}

export function TransferForm({ today, currency }: { today: string; currency: string }) {
  const blank = { date: today, amount: "", fromMethod: "CASH" as Method, toMethod: "BANK" as Method, note: "" };
  const [v, setV] = useState(blank);
  const { busy, run, toast } = useConfirmedSave();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const amt = amountText(v.amount, currency);
    const from = NAME[v.fromMethod];
    const to = NAME[v.toMethod];
    if (!amt) return toast("Enter an amount greater than zero.", "error");
    if (v.fromMethod === v.toMethod) return toast("Choose two different places.", "error");
    void run({
      title: `Move ${amt} from ${from} to ${to}?`,
      text: `${from} goes down and ${to} goes up by ${amt}. Total investment does not change.`,
      confirmText: "Yes, move",
      tone: "info",
      save: () => addTransferAction(v),
      success: `${amt} moved from ${from} to ${to}.`,
      onDone: () => setV(blank),
    });
  }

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
      <div className="mt-4">
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Move money
        </button>
      </div>
    </form>
  );
}

export function DeleteMoneyEntryButton({ id, label }: { id: string; label: string }) {
  const { busy, run } = useConfirmedSave();
  return (
    <button
      type="button"
      onClick={() =>
        run({
          title: "Delete this entry?",
          text: `${label}. The balances change back as if it never happened. A copy stays in the audit log.`,
          confirmText: "Yes, delete",
          tone: "danger",
          save: () => deleteMoneyEntryAction(id),
          success: "Entry deleted.",
        })
      }
      disabled={busy}
      aria-label="Delete"
      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
    </button>
  );
}
