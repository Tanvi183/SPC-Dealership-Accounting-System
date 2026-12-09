"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RotateCcw, Trash2 } from "lucide-react";
import { useConfirm } from "@/components/confirm-dialog";
import { useToast } from "@/components/toast";
import { purgeAction, restoreAction } from "./actions";

const WHAT: Record<string, string> = {
  Sale: "The invoice comes back as a new record. If it was approved it is approved again (new invoice number, the pieces leave stock again); otherwise it waits in Pending Approvals.",
  StockIn: "The stock in comes back as a new Pending record. Approve it from Pending Approvals to add the stock.",
  MoneyEntry: "The entry comes back and the cash, bank and mobile balances count it again.",
};

/** Admin only: bring a deleted record back, after a confirmation; the outcome shows as a toast. */
export function RestoreButton({ archiveId, kind, reference, labelled = false }: { archiveId: string; kind: string; reference: string; labelled?: boolean }) {
  return <ArchiveActionButton mode="restore" archiveId={archiveId} kind={kind} reference={reference} labelled={labelled} />;
}

/** Admin only: erase an archived record for good, after a confirmation; then a toast. */
export function PurgeButton({ archiveId, reference, labelled = false, after }: { archiveId: string; reference: string; labelled?: boolean; after?: string }) {
  return <ArchiveActionButton mode="purge" archiveId={archiveId} kind="" reference={reference} labelled={labelled} after={after} />;
}

function ArchiveActionButton({
  mode,
  archiveId,
  kind,
  reference,
  labelled,
  after,
}: {
  mode: "restore" | "purge";
  archiveId: string;
  kind: string;
  reference: string;
  labelled: boolean;
  after?: string;
}) {
  const purge = mode === "purge";
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function restore() {
    const ok = await confirm(
      purge
        ? {
            title: `Delete ${reference} for good?`,
            text: "The archived copy is erased and cannot be restored any more. This cannot be undone.",
            confirmText: "Yes, delete forever",
            cancelText: "Cancel",
            tone: "danger",
          }
        : { title: `Restore ${reference}?`, text: WHAT[kind], confirmText: "Yes, restore", cancelText: "Cancel", tone: "info" }
    );
    if (!ok) return;
    setBusy(true);
    try {
      const res = purge ? await purgeAction(archiveId) : await restoreAction(archiveId);
      if (!res.ok) {
        toast(res.error ?? "Could not restore.", "error");
        return;
      }
      toast(res.message ?? "Done.");
      if (after) router.push(after);
      router.refresh();
    } catch {
      toast("Request failed. Check your connection and try again.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={restore}
      disabled={busy}
      className={
        purge
          ? labelled
            ? "inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3.5 py-2 text-sm font-semibold text-red-600 transition hover:bg-red-50 disabled:opacity-50"
            : "inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-50 disabled:opacity-50"
          : labelled
            ? "inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
            : "inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-50"
      }
    >
      {busy ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : purge ? (
        <Trash2 className={labelled ? "h-4 w-4" : "h-3.5 w-3.5"} />
      ) : (
        <RotateCcw className={labelled ? "h-4 w-4" : "h-3.5 w-3.5"} />
      )}
      {purge ? "Delete forever" : "Restore"}
    </button>
  );
}
