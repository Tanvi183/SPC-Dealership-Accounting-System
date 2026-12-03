"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { handleActionError, requirePermission } from "@/lib/auth-guards";
import { getRequestIp } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { UserFacingError } from "@/lib/errors";
import { rebuildSheets, retryFailedJobs, runSyncBatch } from "@/lib/sheets/worker";

type Result = { ok: boolean; error?: string; message?: string };

const settingsSchema = z.object({
  spreadsheetId: z
    .string()
    .trim()
    .max(200)
    .transform((v) => v.match(/\/d\/([a-zA-Z0-9_-]+)/)?.[1] ?? v)
    .refine((v) => v === "" || /^[a-zA-Z0-9_-]{20,}$/.test(v), "Paste the spreadsheet link or its ID"),
  isEnabled: z.boolean(),
});

export async function saveSyncSettingsAction(input: unknown): Promise<Result> {
  try {
    const session = await requirePermission("sync:manage");
    const parsed = settingsSchema.safeParse(input);
    if (!parsed.success) throw new UserFacingError(parsed.error.issues[0]?.message ?? "Invalid settings.");
    const data = { spreadsheetId: parsed.data.spreadsheetId || null, isEnabled: parsed.data.isEnabled };
    await prisma.syncSetting.upsert({ where: { id: "default" }, create: { id: "default", ...data }, update: data });
    await prisma.auditLog.create({
      data: { userId: session.user.id, action: "SYNC_SETTINGS_UPDATED", entity: "SyncSetting", entityId: "default", after: data, ip: await getRequestIp() },
    });
    revalidatePath("/sync");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not save.");
  }
}

export async function runSyncNowAction(): Promise<Result> {
  try {
    await requirePermission("sync:manage");
    const r = await runSyncBatch();
    revalidatePath("/sync");
    return r.status === "error" ? { ok: false, error: r.message } : { ok: true, message: r.message };
  } catch (error) {
    return handleActionError(error, "Sync failed.");
  }
}

export async function retryFailedAction(): Promise<Result> {
  try {
    await requirePermission("sync:manage");
    const n = await retryFailedJobs();
    revalidatePath("/sync");
    return { ok: true, message: `${n} rows queued again.` };
  } catch (error) {
    return handleActionError(error, "Could not retry.");
  }
}

export async function rebuildAction(): Promise<Result> {
  try {
    const session = await requirePermission("sync:manage");
    const n = await rebuildSheets();
    await prisma.auditLog.create({
      data: { userId: session.user.id, action: "SYNC_REBUILT", entity: "SyncSetting", entityId: "default", after: { queued: n }, ip: await getRequestIp() },
    });
    revalidatePath("/sync");
    return { ok: true, message: `Sheets cleared; ${n} rows queued. Press "Send now".` };
  } catch (error) {
    if (error instanceof Error && !(error instanceof UserFacingError) && /Google|spreadsheet|credentials/i.test(error.message)) {
      return { ok: false, error: error.message };
    }
    return handleActionError(error, "Rebuild failed.");
  }
}
