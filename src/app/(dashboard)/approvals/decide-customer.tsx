"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { decideCustomerAction } from "@/app/(dashboard)/entries/actions";
import { useConfirm } from "@/components/confirm-dialog";

/** Admin: approve or reject a customer a Manager added. */
export function DecideCustomer({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(decision: "APPROVE" | "REJECT") {
    const ok = await confirm(
      decision === "APPROVE"
        ? { title: `Approve ${name}?`, text: "The customer becomes usable on approved sales.", confirmText: "Yes, approve", tone: "info" }
        : { title: `Reject ${name}?`, text: "The customer is archived and cannot be used.", confirmText: "Yes, reject", tone: "danger" }
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await decideCustomerAction(id, decision);
      if (!res.ok) setError(res.error ?? "Failed.");
      else router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-1.5">
      <button type="button" disabled={busy} onClick={() => decide("APPROVE")} className="rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
        Approve
      </button>
      <button type="button" disabled={busy} onClick={() => decide("REJECT")} className="rounded-md border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50">
        Reject
      </button>
      {error && <span className="text-xs text-red-700">{error}</span>}
    </span>
  );
}
