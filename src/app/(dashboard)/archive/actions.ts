"use server";

import { revalidatePath } from "next/cache";
import { handleActionError, requirePermission } from "@/lib/auth-guards";
import { getRequestIp } from "@/lib/audit";
import { restoreFromArchive } from "@/lib/restore";
import { purgeArchiveRow } from "@/lib/archive";

export interface RestoreActionResult {
  ok: boolean;
  error?: string;
  code?: "FORBIDDEN";
  message?: string;
  href?: string;
}

export async function restoreAction(archiveId: string): Promise<RestoreActionResult> {
  try {
    const session = await requirePermission("entries:edit_approved");
    const res = await restoreFromArchive({ id: session.user.id, role: session.user.role, ip: await getRequestIp() }, archiveId);
    revalidatePath("/", "layout");
    return { ok: true, message: res.message, href: res.href };
  } catch (error) {
    return handleActionError(error, "Could not restore the record.");
  }
}

export async function purgeAction(archiveId: string): Promise<RestoreActionResult> {
  try {
    const session = await requirePermission("entries:edit_approved");
    await purgeArchiveRow({ id: session.user.id, role: session.user.role, ip: await getRequestIp() }, archiveId);
    revalidatePath("/", "layout");
    return { ok: true, message: "Deleted for good." };
  } catch (error) {
    return handleActionError(error, "Could not delete the record.");
  }
}
