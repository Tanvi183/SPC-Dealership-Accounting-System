import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { formatDateTime } from "@/lib/format";
import { ENTRY_TYPE_LABEL } from "@/lib/entries/change-requests";
import type { EntryType } from "@/lib/entries/types";
import { DecideEntryChange } from "./decide-entry-change";

const HREF: Record<EntryType, string> = {
  STOCK_IN: "/stock-in",
  SALE: "/sales",
  SALE_RETURN: "/returns",
  STOCK_ADJUSTMENT: "/stock-adjustments",
  EXPENSE: "/expenses",
  PAYMENT: "/payments",
  PARTNER_TRANSACTION: "/partners/transactions",
};

/**
 * Manager requests to cancel/correct APPROVED entries. The Admin decides here; a Manager sees the
 * answers to their own requests.
 */
export async function EntryChangeRequests({ isAdmin, userId }: { isAdmin: boolean; userId: string }) {
  const rows = await prisma.entryChangeRequest.findMany({
    where: isAdmin ? {} : { requestedById: userId },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 30,
    include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } },
  });
  const pending = rows.filter((r) => r.status === "PENDING");
  if (rows.length === 0) return null;

  return (
    <section className="space-y-3">
      <h2 className="pt-2 text-base font-semibold text-slate-900">
        Requests to cancel or correct approved entries
        {isAdmin && pending.length > 0 && (
          <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">{pending.length} waiting</span>
        )}
      </h2>
      <div className="relative overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
              <th className="px-4 py-2.5 font-medium">Entry</th>
              {isAdmin && <th className="px-4 py-2.5 font-medium">Requested by</th>}
              <th className="px-4 py-2.5 font-medium">What is wrong</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5" aria-label="Actions" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const type = r.entryType as EntryType;
              return (
                <tr key={r.id} className="align-top">
                  <td className="px-4 py-3">
                    <Link href={`${HREF[type] ?? ""}/${r.entryId}`} className="font-medium text-indigo-700 hover:underline">
                      {ENTRY_TYPE_LABEL[type] ?? r.entryType}
                    </Link>
                    {r.entryLabel && <p className="text-xs text-slate-500">{r.entryLabel}</p>}
                    <p className="text-xs text-slate-400">{formatDateTime(r.createdAt)}</p>
                  </td>
                  {isAdmin && <td className="px-4 py-3 text-slate-700">{r.requestedBy.name}</td>}
                  <td className="max-w-md px-4 py-3 text-slate-700">
                    {r.reason}
                    {r.wantsCorrection && <p className="mt-1 text-xs text-slate-500">Will enter a corrected version afterwards.</p>}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        r.status === "PENDING" ? "bg-amber-100 text-amber-800" : r.status === "APPROVED" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-700"
                      }`}
                    >
                      {r.status === "APPROVED" ? "Approved · entry cancelled" : r.status === "PENDING" ? "Waiting" : "Rejected"}
                    </span>
                    {r.decidedBy && (
                      <p className="mt-1 text-xs text-slate-500">
                        {r.decidedBy.name}
                        {r.decisionNote ? `: ${r.decisionNote}` : ""}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">{isAdmin && r.status === "PENDING" && <DecideEntryChange id={r.id} />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
