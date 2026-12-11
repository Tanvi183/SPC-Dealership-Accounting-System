import { prisma } from "@/lib/prisma";
import { formatDateTime } from "@/lib/format";

/** "Edited after approval by … on …: reason", from the latest Admin correction in the audit log. */
export async function EditedNote({ entity, id }: { entity: string; id: string }) {
  const last = await prisma.auditLog.findFirst({
    where: { entity, entityId: id, action: "ENTRY_EDITED_AFTER_APPROVAL" },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, after: true, user: { select: { name: true } } },
  });
  if (!last) return null;
  const reason = (last.after as { reason?: string } | null)?.reason;
  return (
    <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-900">
      <strong>Edited after approval</strong> by {last.user?.name ?? "the Admin"} on {formatDateTime(last.createdAt)}
      {reason ? <>: “{reason}”</> : null}. The old values are kept in the Audit Log.
    </div>
  );
}
