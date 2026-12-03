import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

export interface AuditLogParams {
  userId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  before?: Prisma.InputJsonValue | null;
  after?: Prisma.InputJsonValue | null;
  ip?: string | null;
}

/**
 * Client IP for the audit log, without letting a client spoof it:
 * - On Vercel, x-vercel-forwarded-for is set by the platform (a client value is overwritten).
 * - cf-connecting-ip is only trusted when the app is known to sit behind Cloudflare
 *   (BEHIND_CLOUDFLARE="true"); otherwise any client could send that header.
 * - Generic proxy headers only with TRUST_PROXY="true" or in local development.
 */
export async function getRequestIp(): Promise<string | null> {
  try {
    const h = await headers();
    if (process.env.VERCEL) {
      const vercelIp = h.get("x-vercel-forwarded-for");
      if (vercelIp) return vercelIp.split(",")[0]?.trim() ?? null;
    }

    if (process.env.BEHIND_CLOUDFLARE === "true") {
      const cfIp = h.get("cf-connecting-ip");
      if (cfIp) return cfIp.trim();
    }

    if (process.env.TRUST_PROXY === "true" || process.env.NODE_ENV === "development") {
      const forwarded = h.get("x-forwarded-for");
      if (forwarded) return forwarded.split(",")[0]?.trim() ?? null;
      const realIp = h.get("x-real-ip")?.trim();
      if (realIp) return realIp;
      if (process.env.NODE_ENV === "development") return "127.0.0.1";
    }

    return null;
  } catch {
    return null;
  }
}

export async function writeAuditLog(
  params: AuditLogParams,
  tx?: Prisma.TransactionClient
) {
  const client = tx ?? prisma;
  const ip = params.ip ?? (await getRequestIp());

  try {
    await client.auditLog.create({
      data: {
        userId: params.userId ?? null,
        action: params.action,
        entity: params.entity,
        entityId: params.entityId ?? null,
        before: params.before ?? undefined,
        after: params.after ?? undefined,
        ip,
      },
    });
  } catch (error) {
    if (tx) throw error;
    console.error("Failed to write audit log:", error);
  }
}
