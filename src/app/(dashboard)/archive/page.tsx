import Link from "next/link";
import { Archive } from "lucide-react";
import type { EntryStatus } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { ARCHIVE_KIND_LABEL, listArchive, type ArchiveKind } from "@/lib/archive";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/page-header";
import { StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { RestoreButton } from "./restore-button";

const KINDS: ArchiveKind[] = ["Sale", "StockIn", "MoneyEntry"];

/** Everything an Admin deleted, read-only. The copy is the record as it was when it was deleted. */
export default async function ArchivePage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const session = await requirePagePermission("history:view_all");
  const isAdmin = session.user.role === "ADMIN";
  const { kind: raw } = await searchParams;
  const kind = KINDS.includes(raw as ArchiveKind) ? (raw as ArchiveKind) : undefined;
  const [rows, currency] = await Promise.all([listArchive(kind), getCurrency()]);

  const tab = (k: ArchiveKind | undefined, label: string) => (
    <Link
      key={label}
      href={k ? `/archive?kind=${k}` : "/archive"}
      className={cn(
        "rounded-lg px-3 py-1.5 text-sm font-semibold transition",
        kind === k ? "bg-slate-900 text-white" : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
      )}
    >
      {label}
    </Link>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Archive"
        description="Everything that was deleted, kept as it was at the moment of deletion. Deleted records no longer count in stock, balances or reports until the Admin restores them."
      />
      <div className="flex flex-wrap gap-2">
        {tab(undefined, "All")}
        {KINDS.map((k) => tab(k, ARCHIVE_KIND_LABEL[k]))}
      </div>
      <Table
        head={
          <tr>
            <th className={th}>Deleted on</th>
            <th className={th}>Type</th>
            <th className={th}>Reference</th>
            <th className={th}>Entry date</th>
            <th className={`${th} text-right`}>Amount</th>
            <th className={th}>Status then</th>
            <th className={th}>Deleted by</th>
            <th className={th} />
          </tr>
        }
        empty="Nothing has been deleted."
      >
        {rows.map((r) => (
          <tr key={r.id}>
            <td className={`${td} whitespace-nowrap`}>{formatDateTime(r.deletedAt)}</td>
            <td className={td}>
              <span className="inline-flex items-center gap-1.5 text-slate-700">
                <Archive className="h-3.5 w-3.5 text-slate-400" />
                {ARCHIVE_KIND_LABEL[r.kind]}
              </span>
            </td>
            <td className={td}>
              <Link href={`/archive/${r.id}`} className="font-semibold text-indigo-700 hover:underline">
                {r.reference}
              </Link>
              {r.detail && <span className="block text-xs text-slate-500">{r.detail}</span>}
            </td>
            <td className={td}>{formatDate(r.entryDate)}</td>
            <td className={tdNum}>{r.amount ? formatCurrency(r.amount, currency) : "—"}</td>
            <td className={td}>{r.status ? <StatusBadge status={r.status as EntryStatus} /> : "—"}</td>
            <td className={td}>{r.deletedBy}</td>
            <td className={`${td} whitespace-nowrap text-right`}>
              {r.restored ? (
                <Link href={r.restored.href} className="text-xs font-semibold text-emerald-700 hover:underline">
                  Restored {formatDate(r.restored.at)} →
                </Link>
              ) : (
                isAdmin && <RestoreButton archiveId={r.id} kind={r.kind} reference={r.reference} />
              )}
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
