import type { EntryStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { formatDateTime } from "@/lib/format";
import { ChangeRequestForm } from "./change-request-form";

/**
 * Shown on an entry's page for Managers: request cancellation/correction of their own APPROVED
 * entry, and see how the Admin answered. Admins act directly through the workflow panel.
 */
export async function EntryChangeBox({
  type,
  id,
  status,
  createdById,
}: {
  type: string;
  id: string;
  status: EntryStatus;
  createdById: string;
}) {
  const session = await requireSession();
  const mine = createdById === session.user.id;
  const canAskLater = hasPermission(session.user.role, "entries:request_change") && !hasPermission(session.user.role, "entries:edit_approved");
  if (!canAskLater || !mine) return null;

  const latest = await prisma.entryChangeRequest.findFirst({
    where: { entryType: type, entryId: id },
    orderBy: { createdAt: "desc" },
    include: { decidedBy: { select: { name: true } } },
  });
  const pending = latest?.status === "PENDING";

  return (
    <div className="space-y-2">
      {latest && (
        <div
          className={`rounded-lg border p-3 text-sm ${
            latest.status === "PENDING"
              ? "border-amber-200 bg-amber-50 text-amber-900"
              : latest.status === "APPROVED"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          <strong>
            {latest.status === "PENDING"
              ? "Your change request is waiting for the Admin."
              : latest.status === "APPROVED"
                ? `Change approved${latest.decidedBy ? ` by ${latest.decidedBy.name}` : ""}: this entry was cancelled.${latest.wantsCorrection ? " You can now enter the corrected one." : ""}`
                : `Change request rejected${latest.decidedBy ? ` by ${latest.decidedBy.name}` : ""}.`}
          </strong>
          <p className="mt-1">
            “{latest.reason}” · {formatDateTime(latest.createdAt)}
          </p>
          {latest.decisionNote && <p className="mt-1">Admin note: {latest.decisionNote}</p>}
        </div>
      )}
      {status === "APPROVED" && !pending && <ChangeRequestForm type={type} id={id} />}
    </div>
  );
}
