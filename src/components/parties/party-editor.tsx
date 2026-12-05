"use client";

import { useState } from "react";
import { useConfirm } from "@/components/confirm-dialog";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { archivePartyAction, createPartyAction, updatePartyAction } from "@/app/(dashboard)/entries/actions";
import { Field, inputCls } from "@/components/entries/form-kit";

export interface PartyValues {
  name: string;
  phone: string;
  address: string;
  note: string;
  openingBalance: string;
}

const EMPTY: PartyValues = { name: "", phone: "", address: "", note: "", openingBalance: "" };

/** Add or edit a supplier/customer in a small dialog. */
export function PartyEditor({
  kind,
  id,
  initial,
  allowOpeningBalance,
  currency,
}: {
  kind: "supplier" | "customer";
  id?: string;
  initial?: PartyValues;
  allowOpeningBalance: boolean;
  currency: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<PartyValues>(initial ?? EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = kind === "supplier" ? "supplier" : "customer";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const input = allowOpeningBalance ? v : { ...v, openingBalance: undefined };
      const res = id ? await updatePartyAction(kind, id, input) : await createPartyAction(kind, input);
      if (!res.ok) {
        setError(res.error ?? "Could not save.");
        return;
      }
      setOpen(false);
      if (!id) setV(EMPTY);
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
            ? "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            : "inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-indigo-800"
        }
      >
        {id ? <Pencil className="h-4 w-4" /> : <Plus className="h-4 w-4" />} {id ? "Edit" : `New ${label}`}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true">
          <form onSubmit={submit} className="w-full max-w-lg space-y-3 rounded-xl bg-white p-5 shadow-xl">
            <h2 className="text-lg font-semibold">{id ? `Edit ${label}` : `New ${label}`}</h2>
            <Field label="Name *">
              <input required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Phone">
              <input value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Address">
              <input value={v.address} onChange={(e) => setV({ ...v, address: e.target.value })} className={inputCls} />
            </Field>
            {allowOpeningBalance && (
              <Field
                label={`Opening balance (${currency})`}
                hint={kind === "customer" ? "What the customer already owed before using this system" : "What you already owed this supplier"}
              >
                <input inputMode="decimal" value={v.openingBalance} onChange={(e) => setV({ ...v, openingBalance: e.target.value })} className={inputCls} />
              </Field>
            )}
            <Field label="Note">
              <textarea rows={2} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} className={inputCls} />
            </Field>
            {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}
            <div className="flex justify-end gap-2">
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

export function ArchivePartyButton({ kind, id, archived }: { kind: "supplier" | "customer"; id: string; archived: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-end">
      <button
        type="button"
        onClick={async () => {
          const ok = await confirm(
            archived
              ? { title: "Restore this record?", confirmText: "Yes, restore", tone: "info" }
              : { title: "Archive this record?", text: "Its history stays; it just disappears from pick lists.", confirmText: "Yes, archive", tone: "danger" }
          );
          if (!ok) return;
          const res = await archivePartyAction(kind, id, !archived);
          if (!res.ok) setError(res.error ?? "Failed.");
          else router.refresh();
        }}
        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        {archived ? "Restore" : "Archive"}
      </button>
      {error && <span className="mt-1 text-xs text-red-700">{error}</span>}
    </span>
  );
}
