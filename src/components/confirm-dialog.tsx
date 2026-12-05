"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AlertTriangle, HelpCircle, Trash2 } from "lucide-react";

export type ConfirmTone = "danger" | "warning" | "info";
export interface ConfirmOptions {
  title: string;
  text?: React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  tone?: ConfirmTone;
}

const TONES: Record<ConfirmTone, { ring: string; icon: React.ReactNode; button: string }> = {
  danger: { ring: "bg-red-100 text-red-600", icon: <Trash2 className="h-8 w-8" />, button: "bg-red-600 hover:bg-red-700 focus-visible:ring-red-300" },
  warning: { ring: "bg-amber-100 text-amber-600", icon: <AlertTriangle className="h-8 w-8" />, button: "bg-amber-600 hover:bg-amber-700 focus-visible:ring-amber-300" },
  info: { ring: "bg-indigo-100 text-indigo-600", icon: <HelpCircle className="h-8 w-8" />, button: "bg-indigo-600 hover:bg-indigo-700 focus-visible:ring-indigo-300" },
};

/** A centred "Are you sure?" card (SweetAlert style). Use `useConfirm()` for the promise version. */
export function ConfirmDialog({
  title,
  text,
  confirmText = "Yes, continue",
  cancelText = "Cancel",
  tone = "warning",
  busy,
  onConfirm,
  onCancel,
}: ConfirmOptions & { busy?: boolean; onConfirm: () => void; onCancel: () => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const t = TONES[tone];

  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/50 p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      onMouseDown={(e) => e.target === e.currentTarget && onCancel()}
    >
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xl">
        <div className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full ${t.ring}`}>{t.icon}</div>
        <h3 id="confirm-title" className="mt-4 text-xl font-bold text-slate-900">
          {title}
        </h3>
        {text && <div className="mt-2 text-sm text-slate-600">{text}</div>}
        <div className="mt-6 flex justify-center gap-3">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
          >
            {cancelText}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`rounded-lg px-5 py-2.5 text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 disabled:opacity-60 ${t.button}`}
          >
            {busy ? "Please wait…" : confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

type Ask = (options: ConfirmOptions) => Promise<boolean>;
const ConfirmContext = createContext<Ask | null>(null);

/** Wrap the app once; then `const confirm = useConfirm(); if (!(await confirm({...}))) return;`. */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ options: ConfirmOptions; resolve: (ok: boolean) => void } | null>(null);

  const ask = useCallback<Ask>((options) => new Promise<boolean>((resolve) => setState({ options, resolve })), []);
  const finish = useCallback(
    (ok: boolean) => {
      state?.resolve(ok);
      setState(null);
    },
    [state]
  );

  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      {state && <ConfirmDialog {...state.options} onConfirm={() => finish(true)} onCancel={() => finish(false)} />}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): Ask {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error("useConfirm must be used inside <ConfirmProvider>");
  return ctx;
}
