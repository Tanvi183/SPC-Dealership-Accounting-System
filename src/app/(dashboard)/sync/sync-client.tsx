"use client";

import { useState } from "react";
import { useConfirm } from "@/components/confirm-dialog";
import { useRouter } from "next/navigation";
import { inputCls } from "@/components/entries/form-kit";
import { rebuildAction, retryFailedAction, runSyncNowAction, saveSyncSettingsAction } from "./actions";

export function SyncControls({ spreadsheetId, isEnabled, ready }: { spreadsheetId: string; isEnabled: boolean; ready: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [id, setId] = useState(spreadsheetId);
  const [enabled, setEnabled] = useState(isEnabled);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function run(fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.ok ? r.message ?? "Saved." : r.error ?? "Failed." });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const btn = "rounded-lg px-3 py-1.5 text-sm font-semibold disabled:opacity-50";
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
        <label className="text-sm font-medium text-slate-700">
          Spreadsheet link or ID
          <input value={id} onChange={(e) => setId(e.target.value)} className={`${inputCls} mt-1`} placeholder="https://docs.google.com/spreadsheets/d/…" />
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Sync enabled
        </label>
        <button disabled={busy} onClick={() => run(() => saveSyncSettingsAction({ spreadsheetId: id, isEnabled: enabled }))} className={`${btn} bg-indigo-700 text-white`}>
          Save
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        <button disabled={busy || !ready} onClick={() => run(runSyncNowAction)} className={`${btn} bg-slate-900 text-white`}>
          Send now
        </button>
        <button disabled={busy} onClick={() => run(retryFailedAction)} className={`${btn} border border-slate-300 text-slate-700`}>
          Retry failed
        </button>
        <button
          disabled={busy || !ready}
          onClick={async () => {
            if (await confirm({ title: "Rebuild the sheet?", text: "This clears the backup tabs and resends everything.", confirmText: "Yes, rebuild", tone: "danger" })) run(rebuildAction);
          }}
          className={`${btn} border border-red-300 text-red-700`}
        >
          Rebuild sheet
        </button>
      </div>
      {msg && <p className={`rounded-lg p-2 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>{msg.text}</p>}
    </div>
  );
}
