"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Lock, LockOpen } from "lucide-react";
import { useConfirm } from "@/components/confirm-dialog";
import { closeMonthAction, reopenMonthAction } from "./actions";

/** Close / Reopen for one month. `label` is the readable name ("November 2026"). */
export function MonthActions({ month, label, locked, canClose }: { month: string; label: string; locked: boolean; canClose: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reopening, setReopening] = useState(false);
  const [reason, setReason] = useState("");

  async function run(fn: () => Promise<{ ok: boolean; error?: string }>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Failed.");
      else {
        setReopening(false);
        setReason("");
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!reopening) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setReopening(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reopening]);

  return (
    <div className="flex flex-col items-end gap-1">
      {locked ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => setReopening(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <LockOpen className="h-3.5 w-3.5" /> Reopen
        </button>
      ) : (
        <button
          type="button"
          disabled={busy || !canClose}
          title={canClose ? undefined : "Approve or reject the pending entries of this month first"}
          onClick={async () => {
            if (
              await confirm({
                title: `Close ${label}?`,
                text: "No entry dated in this month can then be added, approved, changed or cancelled, until you reopen it.",
                confirmText: "Yes, close month",
                tone: "warning",
              })
            )
              run(() => closeMonthAction(month));
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Lock className="h-3.5 w-3.5" />}
          {busy ? "Closing…" : "Close month"}
        </button>
      )}
      {error && !reopening && <span className="max-w-xs text-right text-xs text-red-700">{error}</span>}

      {reopening && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => e.target === e.currentTarget && !busy && setReopening(false)}
        >
          <form
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-left shadow-2xl"
            onSubmit={(e) => {
              e.preventDefault();
              if (reason.trim().length >= 3) run(() => reopenMonthAction(month, reason.trim()));
            }}
          >
            <h3 className="text-lg font-bold text-slate-900">Reopen {label}?</h3>
            <p className="mt-1 text-sm text-slate-600">Entries dated in this month can be added or changed again. The reason is kept in the audit log.</p>
            <label className="mt-4 block text-xs font-medium text-slate-700">
              Reason *
              <textarea
                autoFocus
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. a missed expense for this month"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
              />
            </label>
            {error && <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setReopening(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || reason.trim().length < 3}
                className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Reopen month
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
