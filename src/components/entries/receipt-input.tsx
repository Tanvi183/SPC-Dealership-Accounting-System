"use client";

import { useRef, useState } from "react";
import { inputCls } from "@/components/entries/form-kit";

/** Upload a receipt photo/PDF (stored privately) or paste a link. The value is the receipt URL. */
export function ReceiptInput({ value, onChange }: { value: string; onChange: (url: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const internal = value.startsWith("/api/receipts/");

  async function upload(file: File) {
    setError(null);
    if (file.size > 3 * 1024 * 1024) return setError("The file is larger than 3 MB.");
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/receipts", { method: "POST", body });
      const json = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !json.url) throw new Error(json.error ?? "Upload failed.");
      onChange(json.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = "";
    }
  }

  return (
    <div className="space-y-2">
      {internal ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <span>Receipt attached.</span>
          <a href={value} target="_blank" rel="noopener noreferrer" className="font-medium underline">
            View
          </a>
          <button type="button" onClick={() => onChange("")} className="ml-auto text-xs font-medium text-red-700 hover:underline">
            Remove
          </button>
        </div>
      ) : (
        <>
          <input
            ref={ref}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            capture="environment"
            disabled={busy}
            onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
            className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-indigo-700 hover:file:bg-indigo-100"
          />
          <input value={value} onChange={(e) => onChange(e.target.value)} className={inputCls} placeholder="or paste https:// link" />
        </>
      )}
      {busy && <p className="text-xs text-slate-500">Uploading…</p>}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
