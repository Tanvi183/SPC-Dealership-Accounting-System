"use client";

import { useState } from "react";
import { useConfirm } from "@/components/confirm-dialog";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { approveManyEntriesAction } from "@/app/(dashboard)/entries/actions";
import { authRedirectFor } from "@/lib/auth-redirect";

export interface PendingEntryView {
  type: string;
  typeLabel: string;
  id: string;
  href: string;
  entryDate: string;
  createdBy: string;
  summary: string;
  status: "PENDING" | "REJECTED";
  rejectReason: string | null;
}

/** Entries waiting for approval (Admin), or the Manager's own pending and rejected entries. */
export function PendingEntries({ rows, isAdmin }: { rows: PendingEntryView[]; isAdmin: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const key = (r: PendingEntryView) => `${r.type}:${r.id}`;
  const pendingRows = rows.filter((r) => r.status === "PENDING");
  const allSelected = pendingRows.length > 0 && selected.length === pendingRows.length;

  async function approveSelected() {
    const ok = await confirm({
      title: `Approve ${selected.length} entries?`,
      text: "Stock and balances change immediately.",
      confirmText: "Yes, approve",
      tone: "info",
    });
    if (!ok) return;
    setBusy(true);
    setMsg(null);
    try {
      const items = selected.map((k) => {
        const [type, id] = k.split(":");
        return { type: type!, id: id! };
      });
      const res = await approveManyEntriesAction(items);
      const authPath = authRedirectFor({ ...res, code: res.error ? "FORBIDDEN" : undefined });
      if (authPath) {
        router.push(authPath);
        return;
      }
      const failedText = res.failed.length ? ` ${res.failed.length} failed: ${res.failed.map((f) => f.error).join("; ")}` : "";
      setMsg({ ok: res.failed.length === 0 && !res.error, text: res.error ?? `Approved ${res.approved}.${failedText}` });
      setSelected([]);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
        <h2 className="text-sm font-semibold text-slate-900">
          {isAdmin ? `Entries waiting for approval (${pendingRows.length})` : `My pending and rejected entries (${rows.length})`}
        </h2>
        {isAdmin && pendingRows.length > 0 && (
          <button
            type="button"
            disabled={busy || selected.length === 0}
            onClick={approveSelected}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" /> Approve selected ({selected.length})
          </button>
        )}
      </div>
      {msg && <p className={`mx-4 mt-3 rounded-lg p-2 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>{msg.text}</p>}
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-slate-500">{isAdmin ? "Nothing is waiting. 🎉" : "No pending or rejected entries."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
              <tr>
                {isAdmin && (
                  <th className="px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={allSelected}
                      onChange={(e) => setSelected(e.target.checked ? pendingRows.map(key) : [])}
                    />
                  </th>
                )}
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Details</th>
                <th className="px-3 py-2">Entered by</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={key(r)}>
                  {isAdmin && (
                    <td className="px-3 py-2">
                      {r.status === "PENDING" && (
                        <input
                          type="checkbox"
                          aria-label={`Select ${r.typeLabel}`}
                          checked={selected.includes(key(r))}
                          onChange={(e) => setSelected((cur) => (e.target.checked ? [...cur, key(r)] : cur.filter((k) => k !== key(r))))}
                        />
                      )}
                    </td>
                  )}
                  <td className="px-3 py-2 font-medium">{r.typeLabel}</td>
                  <td className="px-3 py-2">{r.entryDate}</td>
                  <td className="px-3 py-2">
                    {r.summary}
                    {r.rejectReason && <span className="block text-xs text-red-700">Rejected: {r.rejectReason}</span>}
                  </td>
                  <td className="px-3 py-2">{r.createdBy}</td>
                  <td className="px-3 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${r.status === "PENDING" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800"}`}>
                      {r.status === "PENDING" ? "Pending" : "Rejected"}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <Link href={r.href} className="text-indigo-700 hover:underline">
                      {isAdmin ? "Review" : r.status === "REJECTED" ? "Fix & resubmit" : "Open"}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
