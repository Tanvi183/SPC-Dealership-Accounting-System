"use client";

import { useState } from "react";
import { useConfirm } from "@/components/confirm-dialog";
import { useRouter } from "next/navigation";
import { Pencil, Plus, X } from "lucide-react";
import { archivePartyAction, createPartyAction, updatePartyAction } from "@/app/(dashboard)/entries/actions";
import { Field, inputCls } from "@/components/entries/form-kit";

export interface PartyValues {
  name: string;
  phone: string;
  address: string;
  note: string;
  openingBalance: string;
  /** Company account details (suppliers only). */
  contactPerson?: string;
  email?: string;
  dealerCode?: string;
  creditLimit?: string;
  paymentTermsDays?: string;
}

const EMPTY: PartyValues = { name: "", phone: "", address: "", note: "", openingBalance: "", contactPerson: "", email: "", dealerCode: "", creditLimit: "", paymentTermsDays: "" };

/** Add or edit a supplier/customer in a small dialog. */
export function PartyEditor({
  kind,
  id,
  initial,
  allowOpeningBalance,
  currency,
  buttonLabel,
}: {
  kind: "supplier" | "customer";
  id?: string;
  initial?: PartyValues;
  allowOpeningBalance: boolean;
  currency: string;
  /** Overrides the button text, e.g. "Set up company". */
  buttonLabel?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<PartyValues>(initial ?? EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = kind === "supplier" ? "company" : "customer";
  const isCompany = kind === "supplier";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const input = allowOpeningBalance ? v : { ...v, openingBalance: undefined, creditLimit: undefined };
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
        {id ? <Pencil className="h-4 w-4" /> : <Plus className="h-4 w-4" />} {buttonLabel ?? (id ? "Edit" : `New ${label}`)}
      </button>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/50 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}
        >
          <form onSubmit={submit} className="w-full max-w-3xl rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-8 py-5">
              <div>
                <h2 className="text-xl font-bold text-slate-900">{id ? `Edit ${label}` : `New ${label}`}</h2>
                <p className="mt-1 text-sm text-slate-500">
                  {isCompany
                    ? "The company you are a dealer of. Purchases and payments build what you owe it."
                    : "Someone you sell to. Sales and payments build their due balance."}
                </p>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100" aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid gap-x-5 gap-y-5 px-8 py-6 text-[15px] sm:grid-cols-2 [&_input]:py-2.5 [&_textarea]:py-2.5">
              <Field label="Name *">
                <input
                  required
                  autoFocus
                  value={v.name}
                  onChange={(e) => setV({ ...v, name: e.target.value })}
                  placeholder={isCompany ? "e.g. ABC Flooring Ltd." : "Customer name"}
                  className={inputCls}
                />
              </Field>
              <Field label="Phone">
                <input value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} placeholder="01XXXXXXXXX" inputMode="tel" className={inputCls} />
              </Field>
              {isCompany && (
                <>
                  <Field label="Contact person" hint="Your sales officer or area manager">
                    <input value={v.contactPerson ?? ""} onChange={(e) => setV({ ...v, contactPerson: e.target.value })} className={inputCls} />
                  </Field>
                  <Field label="Email">
                    <input type="email" value={v.email ?? ""} onChange={(e) => setV({ ...v, email: e.target.value })} placeholder="name@company.com" className={inputCls} />
                  </Field>
                  <Field label="Dealer code / account no." hint="Your ID with the company">
                    <input value={v.dealerCode ?? ""} onChange={(e) => setV({ ...v, dealerCode: e.target.value })} className={`${inputCls} font-mono`} />
                  </Field>
                  <Field label="Payment terms (days)" hint="Days after a purchase that payment is due. Blank = not set.">
                    <input type="number" min="0" max="365" step="1" value={v.paymentTermsDays ?? ""} onChange={(e) => setV({ ...v, paymentTermsDays: e.target.value })} placeholder="e.g. 30" className={inputCls} />
                  </Field>
                  {allowOpeningBalance && (
                    <Field label={`Credit limit (${currency})`} hint="How much the company lets you owe. Blank = no limit." className="sm:col-span-2">
                      <input inputMode="decimal" value={v.creditLimit ?? ""} onChange={(e) => setV({ ...v, creditLimit: e.target.value })} placeholder="e.g. 500000" className={inputCls} />
                    </Field>
                  )}
                </>
              )}
              <Field label="Address" className="sm:col-span-2">
                <input value={v.address} onChange={(e) => setV({ ...v, address: e.target.value })} placeholder="Street, area, city" className={inputCls} />
              </Field>
              {allowOpeningBalance && (
                <Field
                  label={`Opening balance (${currency})`}
                  hint={kind === "customer" ? "What the customer already owed before using this system. Leave blank if nothing." : "What you already owed the company before using this system. Leave blank if nothing."}
                  className="sm:col-span-2"
                >
                  <input inputMode="decimal" value={v.openingBalance} onChange={(e) => setV({ ...v, openingBalance: e.target.value })} placeholder="0.00" className={inputCls} />
                </Field>
              )}
              <Field label="Note" className="sm:col-span-2">
                <textarea rows={3} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="Optional" className={inputCls} />
              </Field>
              {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 sm:col-span-2">{error}</p>}
            </div>

            <div className="flex justify-end gap-3 border-t border-slate-100 px-8 py-4">
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
                Cancel
              </button>
              <button disabled={busy} className="rounded-lg bg-indigo-700 px-6 py-2.5 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50">
                {busy ? "Saving…" : id ? "Save changes" : `Add ${label}`}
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
