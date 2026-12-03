import Link from "next/link";
import { requirePagePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { LoadErrorBanner } from "@/components/load-error-banner";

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
    createdAt: Date;
    user: { name: string; email: string; role: string } | null;
  }> = [];
  let totalCount = 0;
  let actors: Array<{ id: string; name: string; role: string }> = [];
  let distinctEntities: string[] = [];

  let loadError = false;
  try {
    const [fetchedLogs, count, dbActors, dbEntities] = await Promise.all([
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
    ]);

    logs = fetchedLogs;
    totalCount = count;
    actors = dbActors;
    distinctEntities = dbEntities.map((e) => e.entity);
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
        description="Immutable security & activity log recording logins, user management, catalog updates, approvals, and settings."
      />
      {loadError && <LoadErrorBanner what="audit log entries" />}

      {/* Filter Form */}
      <form
        method="GET"
        action="/audit-log"
        className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-4"
      >
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">Action contains</label>
          <input
            name="action"
            defaultValue={actionFilter}
            placeholder="e.g. LOGIN, USER, VARIANT"
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">Entity</label>
          <select
            name="entity"
            defaultValue={entityFilter}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All entities</option>
            {distinctEntities.map((ent) => (
              <option key={ent} value={ent}>
                {ent}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">Actor</label>
          <select
            name="userId"
            defaultValue={userIdFilter}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All users</option>
            {actors.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.role})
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
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Entity</th>
                  <th className="px-4 py-3">IP</th>
                  <th className="px-4 py-3">Before</th>
                  <th className="px-4 py-3">After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      {log.user ? (
                        <div>
                          <p className="font-medium text-slate-900">{log.user.name}</p>
                          <p className="text-slate-500">{log.user.role}</p>
                        </div>
                      ) : (
                        <span className="text-slate-400">System / Anonymous</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono font-semibold text-slate-800">
                        {log.action}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-700">
                      {log.entity}
                      {log.entityId ? ` (${log.entityId.slice(0, 8)}…)` : ""}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-slate-500">
                      {log.ip ?? "—"}
                    </td>
                    <td className="max-w-xs px-4 py-3">
                      {log.before ? (
                        <pre className="max-h-28 overflow-auto rounded bg-rose-50/70 p-2 font-mono text-[11px] text-rose-900">
                          {JSON.stringify(log.before, null, 2)}
                        </pre>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="max-w-xs px-4 py-3">
                      {log.after ? (
                        <pre className="max-h-28 overflow-auto rounded bg-slate-50 p-2 font-mono text-[11px] text-slate-800">
                          {JSON.stringify(log.after, null, 2)}
                        </pre>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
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
