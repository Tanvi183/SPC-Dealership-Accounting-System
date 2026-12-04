import { NextResponse, type NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** GET /api/receipts/:id → the file. Admin and Shareholders see all; a Manager sees only their own uploads. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let session;
  try {
    session = await requirePermission("catalog:view");
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.message.startsWith("Authentication") ? 401 : 403 });
    }
    throw error;
  }
  const { id } = await params;
  const r = await prisma.receipt.findUnique({ where: { id } });
  if (!r || (r.kind !== "PHOTO" && session.user.role === "MANAGER" && r.createdById !== session.user.id)) {
    return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
  }
  return new NextResponse(Buffer.from(r.data), {
    headers: {
      "Content-Type": r.contentType,
      "Content-Length": String(r.size),
      "Content-Disposition": `inline; filename="receipt-${r.id}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
    },
  });
}
