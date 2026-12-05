"use client";

import { CheckCircle2, Circle, Loader2 } from "lucide-react";
import { leaveForm } from "@/components/entries/form-kit";

/** Shared building blocks for the step-by-step entry forms (New sale, New stock in). */

export const PAY_METHODS = [
  { value: "CASH", label: "Cash" },
  { value: "BANK", label: "Bank" },
  { value: "MOBILE", label: "Mobile" },
] as const;
export type PayMethod = (typeof PAY_METHODS)[number]["value"];

export function Step({ n, title, done, hint, children }: { n: number; title: string; done: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
      <div className="mb-4 flex items-start gap-3">
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold ${done ? "bg-emerald-100 text-emerald-700" : "bg-indigo-100 text-indigo-700"}`}>
          {done ? <CheckCircle2 className="h-4 w-4" /> : n}
        </span>
        <div>
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
        </div>
        {!done && <Circle className="ml-auto mt-1 h-3 w-3 text-slate-300" aria-hidden />}
      </div>
      {children}
    </section>
  );
}

export function SummaryRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="tabular-nums text-slate-800">{children}</dd>
    </div>
  );
}

export function QuickButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700">
      {children}
    </button>
  );
}

export function MethodPicker({ value, onChange }: { value: PayMethod; onChange: (v: PayMethod) => void }) {
  return (
    <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
      {PAY_METHODS.map((m) => (
        <button
          key={m.value}
          type="button"
          onClick={() => onChange(m.value)}
          className={`rounded-md py-2 text-sm font-medium ${value === m.value ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200" : "text-slate-500 hover:text-slate-800"}`}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

/** Save / Cancel block at the bottom of the summary panel. */
export function SummaryActions({ busy, ready, label, help }: { busy: boolean; ready: boolean; label: string; help: string }) {
  return (
    <div className="space-y-2 border-t border-slate-100 bg-slate-50/60 px-5 py-4">
      <button
        type="submit"
        disabled={busy || !ready}
        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        {busy ? "Saving..." : label}
      </button>
      <button type="button" onClick={leaveForm} disabled={busy} className="w-full rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
        Cancel
      </button>
      <p className="pt-1 text-center text-xs text-slate-500">{help}</p>
    </div>
  );
}
