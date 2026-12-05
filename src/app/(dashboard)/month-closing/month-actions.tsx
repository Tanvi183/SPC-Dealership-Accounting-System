"use client";

import { useState } from "react";
import { useConfirm } from "@/components/confirm-dialog";
import { useRouter } from "next/navigation";
import { closeMonthAction, reopenMonthAction } from "./actions";

export function MonthActions({ month, locked, canClose }: { month: string; locked: boolean; canClose: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<{ ok: boolean; error?: string }>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Failed.");
      else router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      {locked ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const reason = prompt(`Why reopen ${month}? (logged)`);
            if (reason) run(() => reopenMonthAction(month, reason));
          }}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          Reopen
        </button>
      ) : (
        <button
          type="button"
          disabled={busy || !canClose}
          title={canClose ? undefined : "Only finished months can be closed"}
          onClick={async () => {
            if (await confirm({ title: `Close ${month}?`, text: "No entry dated in it can then be added, changed or cancelled.", confirmText: "Yes, close month", tone: "warning" })) run(() => closeMonthAction(month));
          }}
          className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
        >
          {busy ? "Working…" : "Close month"}
        </button>
      )}
      {error && <span className="max-w-xs text-right text-xs text-red-700">{error}</span>}
    </div>
  );
}
