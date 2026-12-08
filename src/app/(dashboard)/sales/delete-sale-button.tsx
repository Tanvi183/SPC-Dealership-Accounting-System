"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";
import type { EntryStatus } from "@prisma/client";
import { deleteSaleAction } from "@/app/(dashboard)/entries/actions";
import { useConfirm } from "@/components/confirm-dialog";

const btn =
  "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50";

/**
 * Admin only: delete one invoice after a confirmation that says what it changes. With `labelled`
 * it is a full button (details page) and goes back to the Sales list once the invoice is gone.
 */
export function DeleteSaleButton({
  id,
  label,
  status,
  total,
  labelled = false,
}: {
  id: string;
  label: string;
  status: EntryStatus;
  total: string;
  labelled?: boolean;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);

  async function remove() {
    const text =
      status === "APPROVED"
        ? `This invoice (${total}) is approved. Deleting it puts its pieces back into Sellable stock and removes its sale, cash received and customer due from all reports. This cannot be undone; a copy stays in the audit log.`
        : status === "PENDING"
          ? "It is still waiting for approval, so stock and balances do not change. This cannot be undone; a copy stays in the audit log."
          : "It no longer counts anywhere, so stock and balances do not change. This cannot be undone; a copy stays in the audit log.";
    const ok = await confirm({ title: `Delete ${label}?`, text, confirmText: "Yes, delete", cancelText: "Keep it", tone: "danger" });
    if (!ok) return;
    setBusy(true);
    const res = await deleteSaleAction(id);
    setBusy(false);
    if (!res.ok) {
      await confirm({ title: "Could not delete", text: res.error ?? "Try again.", confirmText: "OK", cancelText: "Close", tone: "warning" });
      return;
    }
    if (labelled) router.push("/sales");
    router.refresh();
  }

  if (labelled) {
    return (
      <button
        type="button"
        onClick={remove}
        disabled={busy}
        className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3.5 py-2 text-sm font-semibold text-red-600 transition hover:bg-red-50 disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete
      </button>
    );
  }

  return (
    <button type="button" onClick={remove} disabled={busy} className={btn} title="Delete invoice" aria-label={`Delete ${label}`}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
    </button>
  );
}
