"use client";

import { useState } from "react";
import { useConfirm } from "@/components/confirm-dialog";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { archiveExpenseCategoryAction, createExpenseCategoryAction } from "@/app/(dashboard)/entries/actions";
import { inputCls } from "@/components/entries/form-kit";

export function CategoryManager({ categories }: { categories: Array<{ id: string; name: string }> }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<{ ok: boolean; error?: string }>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Failed.");
      else router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {categories.map((c) => (
          <span key={c.id} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-sm">
            {c.name}
            <button
              type="button"
              disabled={busy}
              title="Archive"
              onClick={async () => {
                if (await confirm({ title: `Archive "${c.name}"?`, text: "Past expenses keep it.", confirmText: "Yes, archive", tone: "danger" })) run(() => archiveExpenseCategoryAction(c.id));
              }}
              className="text-slate-400 hover:text-red-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </span>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const r = await createExpenseCategoryAction(name);
            if (r.ok) setName("");
            return r;
          });
        }}
        className="flex max-w-md gap-2"
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New category" className={inputCls} />
        <button disabled={busy || !name.trim()} className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
          Add
        </button>
      </form>
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
