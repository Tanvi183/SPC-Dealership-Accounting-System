import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { runSyncBatch } from "@/lib/sheets/worker";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function cronAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  const header = req.headers.get("authorization") ?? "";
  if (!secret || secret.length < 16) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Sync worker: called by Vercel Cron (Bearer CRON_SECRET) or by a signed-in, live-checked Admin. */
export async function GET(req: NextRequest) {
  if (!cronAuthorized(req)) {
    try {
      await requirePermission("sync:manage");
    } catch (error) {
      if (error instanceof AuthorizationError) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
      throw error;
    }
  }
  const result = await runSyncBatch();
  return NextResponse.json(result, { status: result.status === "error" ? 502 : 200 });
}
