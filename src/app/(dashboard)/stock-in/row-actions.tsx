"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, Loader2, Trash2 } from "lucide-react";
import type { EntryStatus } from "@prisma/client";
import { deleteStockInAction } from "@/app/(dashboard)/entries/actions";
import { useConfirm } from "@/components/confirm-dialog";

const btn = "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:text-slate-900";

/** View, and for the Admin delete, on one stock-in row. */
export function StockInRowActions({ id, label, status, canDelete }: { id: string; label: string; status: EntryStatus; canDelete: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);

  async function remove() {
    if (status === "APPROVED") {
      const open = await confirm({
        title: "Cancel it first",
        text: `${label} is approved: its stock and the company balance are already counted. Open it and use Cancel entry to reverse them, then you can delete it.`,
        confirmText: "Open entry",
        cancelText: "Close",
        tone: "info",
      });
      if (open) router.push(`/stock-in/${id}`);
      return;
    }
    const ok = await confirm({
      title: `Delete ${label}?`,
      text:
        status === "CANCELLED"
          ? "It is removed from the list for good. Its stock was already reversed, so stock and balances do not change. A copy stays in the audit log."
          : "It never changed stock or balances, so nothing else changes. This cannot be undone; a copy stays in the audit log.",
      confirmText: "Yes, delete",
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    const res = await deleteStockInAction(id);
    setBusy(false);
    if (!res.ok) {
      await confirm({ title: "Could not delete", text: res.error ?? "Try again.", confirmText: "OK", cancelText: "Close", tone: "warning" });
      return;
    }
    router.refresh();
  }

  return (
    <div className="flex items-center justify-end gap-1.5">
      <Link href={`/stock-in/${id}`} className={`${btn} hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700`} title="View" aria-label={`View ${label}`}>
        <Eye className="h-4 w-4" />
      </Link>
      {canDelete && (
        <button
          type="button"
          onClick={remove}
          disabled={busy}
          className={`${btn} hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50`}
          title={status === "APPROVED" ? "Cancel first, then delete" : "Delete"}
          aria-label={`Delete ${label}`}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
        </button>
      )}
    </div>
  );
}
