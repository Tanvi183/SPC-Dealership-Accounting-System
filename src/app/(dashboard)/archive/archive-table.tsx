import Link from "next/link";
import type { EntryStatus } from "@prisma/client";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import type { ArchiveKind, ArchiveRow } from "@/lib/archive";
import { StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { PurgeButton, RestoreButton } from "./restore-button";

export const ARCHIVE_HOME: Record<ArchiveKind, string> = {
  Sale: "/sales/archive",
  StockIn: "/stock-in/archive",
  MoneyEntry: "/money#archive",
};

/** One section's deleted records, with Restore and Delete forever for the Admin. */
export function ArchiveTable({ rows, currency, isAdmin, withStatus = true }: { rows: ArchiveRow[]; currency: string; isAdmin: boolean; withStatus?: boolean }) {
  return (
    <Table
      head={
        <tr>
          <th className={th}>Deleted on</th>
          <th className={th}>Reference</th>
          <th className={th}>Entry date</th>
          <th className={`${th} text-right`}>Amount</th>
          {withStatus && <th className={th}>Status then</th>}
          <th className={th}>Deleted by</th>
          <th className={th} />
        </tr>
      }
      empty="Nothing has been deleted here."
    >
      {rows.map((r) => (
        <tr key={r.id}>
          <td className={`${td} whitespace-nowrap`}>{formatDateTime(r.deletedAt)}</td>
          <td className={td}>
            <Link href={`/archive/${r.id}`} className="font-semibold text-indigo-700 hover:underline">
              {r.reference}
            </Link>
            {r.detail && <span className="block text-xs text-slate-500">{r.detail}</span>}
          </td>
          <td className={td}>{formatDate(r.entryDate)}</td>
          <td className={tdNum}>{r.amount ? formatCurrency(r.amount, currency) : "—"}</td>
          {withStatus && <td className={td}>{r.status ? <StatusBadge status={r.status as EntryStatus} /> : "—"}</td>}
          <td className={td}>{r.deletedBy}</td>
          <td className={`${td} whitespace-nowrap text-right`}>
            <div className="flex items-center justify-end gap-2">
              {r.restored ? (
                <Link href={r.restored.href} className="text-xs font-semibold text-emerald-700 hover:underline">
                  Restored {formatDate(r.restored.at)} →
                </Link>
              ) : (
                isAdmin && <RestoreButton archiveId={r.id} kind={r.kind} reference={r.reference} />
              )}
              {isAdmin && <PurgeButton archiveId={r.id} reference={r.reference} />}
            </div>
          </td>
        </tr>
      ))}
    </Table>
  );
}
