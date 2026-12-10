"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Pencil, ShieldAlert, Undo2, XCircle } from "lucide-react";
import type { EntryStatus } from "@prisma/client";
import { approveEntryAction, cancelEntryAction, rejectEntryAction } from "@/app/(dashboard)/entries/actions";
import { authRedirectFor } from "@/lib/auth-redirect";

type Mode = "APPROVE" | "REJECT" | "CANCEL";

/**
 * Approve / reject / cancel buttons for one entry (Admin), and "Fix & resubmit" for the creator of a
 * rejected entry. Every step runs through the shared entry engine on the server.
 */
export function WorkflowPanel({
  type,
  id,
  status,
  canApprove,
  canCancel,
  editHref,
  approvedEditHref,
  rejectReason,
  cancelReason,
}: {
  type: string;
  id: string;
  status: EntryStatus;
  canApprove: boolean;
  canCancel: boolean;
  /** Link to the form for fixing a rejected entry (only for its creator). */
  editHref?: string;
  /** Link to the form for correcting an APPROVED entry in place (Admin only). */
  approvedEditHref?: string;
  rejectReason?: string | null;
  cancelReason?: string | null;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!mode) return;
    setBusy(true);
    setError(null);
    try {
      const res =
        mode === "APPROVE"
          ? await approveEntryAction(type, id, text)
          : mode === "REJECT"
            ? await rejectEntryAction(type, id, text)
            : await cancelEntryAction(type, id, text);
      const authPath = authRedirectFor(res);
      if (authPath) {
        router.push(authPath);
        return;
      }
      if (!res.ok) {
        setError(res.error ?? "Something went wrong.");
        return;
      }
      setMode(null);
      setText("");
      router.refresh();
    } catch {
      setError("Request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const showApprove = canApprove && status === "PENDING";
  const showCancel = canCancel && status === "APPROVED";
  const showEdit = Boolean(editHref) && status === "REJECTED";
  const showApprovedEdit = Boolean(approvedEditHref) && status === "APPROVED";

  return (
    <div className="space-y-3">
      {status === "REJECTED" && rejectReason && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <strong>Rejected:</strong> {rejectReason}
        </div>
      )}
      {status === "CANCELLED" && cancelReason && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
          <strong>Cancelled:</strong> {cancelReason}
        </div>
      )}
      {error && !mode && (
        <div className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {(showApprove || showCancel || showEdit || showApprovedEdit) && (
        <div className="flex flex-wrap gap-2">
          {showApprovedEdit && (
            <Link
              href={approvedEditHref!}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              <Pencil className="h-4 w-4" /> Edit
            </Link>
          )}
          {showApprove && (
            <>
              <button
                type="button"
                onClick={() => setMode("APPROVE")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
              >
                <CheckCircle2 className="h-4 w-4" /> Approve
              </button>
              <button
                type="button"
                onClick={() => setMode("REJECT")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm font-semibold text-red-700 hover:bg-red-100"
              >
                <XCircle className="h-4 w-4" /> Reject
              </button>
            </>
          )}
          {showCancel && (
            <button
              type="button"
              onClick={() => setMode("CANCEL")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Undo2 className="h-4 w-4" /> Cancel entry
            </button>
          )}
          {showEdit && (
            <Link
              href={editHref!}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100"
            >
              <Pencil className="h-4 w-4" /> Fix &amp; resubmit
            </Link>
          )}
        </div>
      )}

      {mode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <form onSubmit={submit} className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">
              {mode === "APPROVE" ? "Approve entry" : mode === "REJECT" ? "Reject entry" : "Cancel approved entry"}
            </h3>
            <p className="text-sm text-slate-600">
              {mode === "APPROVE"
                ? "Approving posts its stock and money effects now, in one step."
                : mode === "REJECT"
                  ? "The person who entered it sees your reason and can fix and resubmit."
                  : "The entry stays on record; its stock effect is reversed and it stops counting. This cannot be undone."}
            </p>
            <textarea
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              required={mode !== "APPROVE"}
              minLength={mode !== "APPROVE" ? 3 : undefined}
              placeholder={mode === "APPROVE" ? "Optional note for the audit log" : "Reason (required)"}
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
              <button
                type="submit"
                disabled={busy}
                className={`rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 ${
                  mode === "APPROVE" ? "bg-emerald-700 hover:bg-emerald-800" : "bg-red-600 hover:bg-red-700"
                }`}
              >
                {busy ? "Working..." : mode === "APPROVE" ? "Confirm approval" : mode === "REJECT" ? "Confirm rejection" : "Confirm cancellation"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
