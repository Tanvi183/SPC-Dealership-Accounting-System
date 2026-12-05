"use client";

import { useState } from "react";
import { useConfirm } from "@/components/confirm-dialog";
import { useRouter } from "next/navigation";
import { Pencil, UserPlus } from "lucide-react";
import { archivePartnerAction, savePartnerAction } from "@/app/(dashboard)/entries/actions";
import { Field, inputCls } from "@/components/entries/form-kit";

interface PartnerValues {
  name: string;
  userId: string;
  sharePercent: string;
  openingCapital: string;
}

export function PartnerEditor({
  shareholders,
  currency,
  id,
  initial,
}: {
  shareholders: Array<{ id: string; name: string }>;
  currency: string;
  id?: string;
  initial?: PartnerValues;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<PartnerValues>(initial ?? { name: "", userId: "", sharePercent: "", openingCapital: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await savePartnerAction(v, id);
      if (!res.ok) {
        setError(res.error ?? "Could not save.");
        return;
      }
      setOpen(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function archive() {
    if (!id) return;
    const ok = await confirm({
      title: `Archive ${initial?.name ?? "this partner"}?`,
      text: "Their history stays, but they leave profit sharing and new transactions.",
      confirmText: "Yes, archive",
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await archivePartnerAction(id);
      if (!res.ok) {
        setError(res.error ?? "Could not archive.");
        return;
      }
      setOpen(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          id
            ? "inline-flex items-center gap-1 text-sm text-indigo-700 hover:underline"
            : "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        }
      >
        {id ? <Pencil className="h-3.5 w-3.5" /> : <UserPlus className="h-4 w-4" />} {id ? "Edit" : "New partner"}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true">
          <form onSubmit={submit} className="w-full max-w-md space-y-3 rounded-xl bg-white p-5 text-left shadow-xl">
            <h2 className="text-lg font-semibold">{id ? "Edit partner" : "New partner"}</h2>
            <Field label="Name *">
              <input required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Share % *" hint="All partners together cannot exceed 100%">
              <input required inputMode="decimal" value={v.sharePercent} onChange={(e) => setV({ ...v, sharePercent: e.target.value })} className={inputCls} />
            </Field>
            <Field label={`Opening capital (${currency})`}>
              <input inputMode="decimal" value={v.openingCapital} onChange={(e) => setV({ ...v, openingCapital: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Shareholder login" hint="Optional: link the partner's login">
              <select value={v.userId} onChange={(e) => setV({ ...v, userId: e.target.value })} className={inputCls}>
                <option value="">None</option>
                {shareholders.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
            {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}
            <div className="flex justify-end gap-2">
              {id && (
                <button type="button" disabled={busy} onClick={archive} className="mr-auto rounded-lg border border-red-200 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50">
                  Archive partner
                </button>
              )}
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm">
                Close
              </button>
              <button disabled={busy} className="rounded-lg bg-indigo-700 px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
