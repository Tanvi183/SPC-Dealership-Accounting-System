"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileEdit } from "lucide-react";
import { requestEntryChangeAction } from "@/app/(dashboard)/entries/actions";
import { authRedirectFor } from "@/lib/auth-redirect";

/** Manager: "Request cancellation / correction" for one of their own approved entries. */
export function ChangeRequestForm({ type, id }: { type: string; id: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [wantsCorrection, setWantsCorrection] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await requestEntryChangeAction(type, id, reason, wantsCorrection);
      const authPath = authRedirectFor(res);
      if (authPath) return router.push(authPath);
      if (!res.ok) return setError(res.error ?? "Could not send the request.");
      setOpen(false);
      setReason("");
      router.refresh();
    } catch {
      setError("Request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100"
      >
        <FileEdit className="h-4 w-4" /> Request cancellation / correction
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <form onSubmit={submit} className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Request a change to this approved entry</h3>
            <p className="text-sm text-slate-600">
              The entry stays exactly as it is until the Admin decides. If approved, it is cancelled (stock and money effects are reversed, history is kept).
            </p>
            <label className="flex items-start gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={wantsCorrection} onChange={(e) => setWantsCorrection(e.target.checked)} className="mt-0.5" />
              <span>I need to enter a corrected version afterwards (otherwise it is just cancelled).</span>
            </label>
            <textarea
              rows={4}
              required
              minLength={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="What is wrong and what should it be? (required)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            {error && <p className="text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">
                Back
              </button>
              <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
                {busy ? "Sending..." : "Send to Admin"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
