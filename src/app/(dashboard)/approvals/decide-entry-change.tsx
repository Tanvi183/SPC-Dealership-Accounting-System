"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { decideEntryChangeAction } from "@/app/(dashboard)/entries/actions";
import { authRedirectFor } from "@/lib/auth-redirect";

/** Admin: approve (cancels the entry) or reject one Manager change request. */
export function DecideEntryChange({ id }: { id: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<"APPROVE" | "REJECT" | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!mode) return;
    setBusy(true);
    setError(null);
    try {
      const res = await decideEntryChangeAction(id, mode, note);
      const authPath = authRedirectFor(res);
      if (authPath) return router.push(authPath);
      if (!res.ok) return setError(res.error ?? "Could not decide the request.");
      setMode(null);
      setNote("");
      router.refresh();
    } catch {
      setError("Request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex justify-end gap-1.5">
        <button type="button" onClick={() => setMode("APPROVE")} className="rounded-md bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800">
          Approve
        </button>
        <button type="button" onClick={() => setMode("REJECT")} className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100">
          Reject
        </button>
      </div>
      {mode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 text-left">
          <form onSubmit={submit} className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">{mode === "APPROVE" ? "Approve and cancel the entry" : "Reject the request"}</h3>
            <p className="text-sm text-slate-600">
              {mode === "APPROVE"
                ? "The entry is cancelled: its stock and money effects are reversed and history is kept. This cannot be undone."
                : "The entry stays as it is. The Manager sees your reason."}
            </p>
            <textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              required={mode === "REJECT"}
              minLength={mode === "REJECT" ? 3 : undefined}
              placeholder={mode === "REJECT" ? "Reason (required)" : "Optional note"}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            {error && <p className="text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setMode(null);
                  setError(null);
                }}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Back
              </button>
              <button type="submit" disabled={busy} className={`rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 ${mode === "APPROVE" ? "bg-emerald-700" : "bg-red-600"}`}>
                {busy ? "Working..." : "Confirm"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
