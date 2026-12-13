import Link from "next/link";
import { requirePagePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { actionLabel, actionOptionLabel, describeChanges, entityLabel, roleLabel } from "@/lib/audit-labels";
import { auditRefKey, auditRefs, type AuditRef } from "@/lib/audit-refs";

const PAGE_SIZE = 50;

export default async function AuditLogPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; entity?: string; userId?: string; page?: string }>;
}) {
  await requirePagePermission("audit:view");

  const params = await searchParams;
  const actionFilter = params.action?.trim() || "";
  const entityFilter = params.entity?.trim() || "";
  const userIdFilter = params.userId?.trim() || "";
  const currentPage = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);

  const where = {
    ...(actionFilter ? { action: { contains: actionFilter, mode: "insensitive" as const } } : {}),
    ...(entityFilter ? { entity: entityFilter } : {}),
    ...(userIdFilter ? { userId: userIdFilter } : {}),
  };

  let logs: Array<{
    id: string;
    action: string;
    entity: string;
    entityId: string | null;
    before: unknown;
    after: unknown;
    ip: string | null;
    userId: string | null;
    createdAt: Date;
    user: { name: string; email: string; role: string } | null;
  }> = [];
  let totalCount = 0;
  let actors: Array<{ id: string; name: string; role: string }> = [];
  let distinctEntities: string[] = [];
  let distinctActions: string[] = [];
  let refs = new Map<string, AuditRef>();

  let loadError = false;
  try {
    const [fetchedLogs, count, dbActors, dbEntities, dbActions] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        skip: (currentPage - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        orderBy: { createdAt: "desc" },
        include: {
          user: {
            select: { name: true, email: true, role: true },
          },
        },
      }),
      prisma.auditLog.count({ where }),
      prisma.user.findMany({
        orderBy: { name: "asc" },
        select: { id: true, name: true, role: true },
      }),
      prisma.auditLog.findMany({
        distinct: ["entity"],
        select: { entity: true },
        orderBy: { entity: "asc" },
      }),
      prisma.auditLog.findMany({ distinct: ["action"], select: { action: true }, orderBy: { action: "asc" } }),
    ]);

    logs = fetchedLogs;
    totalCount = count;
    actors = dbActors;
    distinctEntities = dbEntities.map((e) => e.entity);
    distinctActions = dbActions.map((a) => a.action);
    refs = await auditRefs(logs);
  } catch (error) {
    loadError = true;
    console.error("Failed to load audit log entries:", error);
    logs = [];
  }

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  function buildPageHref(pageNum: number) {
    const q = new URLSearchParams();
    if (actionFilter) q.set("action", actionFilter);
    if (entityFilter) q.set("entity", entityFilter);
    if (userIdFilter) q.set("userId", userIdFilter);
    q.set("page", String(pageNum));
    return `/audit-log?${q.toString()}`;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit Log"
        description="Who did what, and when: sign-ins, entries, approvals, catalog and settings changes, and downloads. Entries can never be edited or removed."
      />
      {loadError && <LoadErrorBanner what="audit log entries" />}

      {/* Filter Form */}
      <form
        method="GET"
        action="/audit-log"
        className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-4"
      >
        <div>
          <label htmlFor="f-action" className="mb-1 block text-xs font-medium text-slate-700">What happened</label>
          <select id="f-action" name="action" defaultValue={actionFilter} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm">
            <option value="">Anything</option>
            {distinctActions
              .map((a) => ({ a, label: actionOptionLabel(a) }))
              .sort((x, y) => x.label.localeCompare(y.label) || x.a.localeCompare(y.a))
              .map(({ a, label }) => (
                <option key={a} value={a}>
                  {label}
                </option>
              ))}
          </select>
        </div>
        <div>
          <label htmlFor="f-entity" className="mb-1 block text-xs font-medium text-slate-700">Record type</label>
          <select
            id="f-entity"
            name="entity"
            defaultValue={entityFilter}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All records</option>
            {distinctEntities
              .map((ent) => ({ ent, label: entityLabel(ent) }))
              .sort((x, y) => x.label.localeCompare(y.label))
              .map(({ ent, label }) => (
                <option key={ent} value={ent}>
                  {label}
                </option>
              ))}
          </select>
        </div>
        <div>
          <label htmlFor="f-user" className="mb-1 block text-xs font-medium text-slate-700">Who</label>
          <select
            id="f-user"
            name="userId"
            defaultValue={userIdFilter}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All users</option>
            {actors.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({roleLabel(a.role)})
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-end gap-2">
          <button
            type="submit"
            className="rounded-lg bg-slate-900 px-4 py-1.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Filter
          </button>
          {(actionFilter || entityFilter || userIdFilter) && (
            <Link
              href="/audit-log"
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Reset
            </Link>
          )}
        </div>
      </form>

      {/* Audit Log Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        {logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No audit log entries match the current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">When</th>
                  <th className="px-4 py-3">Who</th>
                  <th className="px-4 py-3">What happened</th>
                  <th className="px-4 py-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {logs.map((log) => {
                  // Sign-ins and password changes are about the person in the "Who" column already.
                  const self = log.entity === "User" && log.entityId !== null && log.entityId === log.userId;
                  const ref = log.entityId && !self ? refs.get(auditRefKey(log.entity, log.entityId)) : undefined;
                  const changes = describeChanges(log.before, log.after);
                  const line = (c: (typeof changes)[number], i: number) => (
                    <li key={i} className="leading-snug">
                      <span className="text-slate-500">{c.field}:</span>{" "}
                      {c.from !== undefined && c.to !== undefined ? (
                        <>
                          <span className="text-rose-700 line-through decoration-rose-300">{c.from}</span> <span className="text-slate-400">→</span>{" "}
                          <span className="font-medium text-slate-900">{c.to}</span>
                        </>
                      ) : c.to !== undefined ? (
                        <span className="text-slate-800">{c.to}</span>
                      ) : (
                        <span className="text-slate-800">{c.from}</span>
                      )}
                    </li>
                  );
                  return (
                    <tr key={log.id}>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                        {formatDateTime(log.createdAt)}
                        {log.ip && <span className="block font-mono text-[11px] text-slate-400">IP {log.ip}</span>}
                      </td>
                      <td className="px-4 py-3">
                        {log.user ? (
                          <div>
                            <p className="font-medium text-slate-900">{log.user.name}</p>
                            <p className="text-xs text-slate-500">{roleLabel(log.user.role)}</p>
                          </div>
                        ) : (
                          <span className="text-slate-400">System</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{actionLabel(log.action)}</p>
                        {!self && <p className="text-xs text-slate-500">
                          {entityLabel(log.entity)}
                          {ref ? (
                            <>
                              {" · "}
                              {ref.href ? (
                                <Link href={ref.href} className="font-medium text-indigo-700 hover:underline">
                                  {ref.label}
                                </Link>
                              ) : (
                                <span className="font-medium text-slate-700">{ref.label}</span>
                              )}
                            </>
                          ) : log.entityId && log.entity !== "User" ? (
                            <span className="text-slate-400"> · no longer exists</span>
                          ) : null}
                        </p>}
                      </td>
                      <td className="max-w-md px-4 py-3 text-xs">
                        {changes.length === 0 ? (
                          <span className="text-slate-400">—</span>
                        ) : changes.length <= 4 ? (
                          <ul className="space-y-0.5">{changes.map(line)}</ul>
                        ) : (
                          <>
                            <ul className="space-y-0.5">{changes.slice(0, 3).map(line)}</ul>
                            <details className="mt-1">
                              <summary className="cursor-pointer text-indigo-700">{changes.length - 3} more</summary>
                              <ul className="mt-1 space-y-0.5">{changes.slice(3).map((c, i) => line(c, i + 3))}</ul>
                            </details>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalCount > PAGE_SIZE && (
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
            <span>
              Page {currentPage} of {totalPages} ({totalCount} total events)
            </span>
            <div className="flex gap-2">
              {currentPage > 1 && (
                <Link
                  href={buildPageHref(currentPage - 1)}
                  className="rounded border border-slate-300 px-3 py-1 font-medium hover:bg-slate-50"
                >
                  Previous
                </Link>
              )}
              {currentPage < totalPages && (
                <Link
                  href={buildPageHref(currentPage + 1)}
                  className="rounded border border-slate-300 px-3 py-1 font-medium hover:bg-slate-50"
                >
                  Next
                </Link>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
