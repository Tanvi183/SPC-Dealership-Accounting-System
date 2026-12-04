import { NextResponse, type NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { MAX_RECEIPT_BYTES, sniffReceiptType } from "@/lib/receipts";

export const dynamic = "force-dynamic";

/** POST /api/receipts (multipart field "file") → { url }. Photos or PDFs up to 3 MB. */
export async function POST(req: NextRequest) {
  let session;
  try {
    session = await requirePermission(new URL(req.url).searchParams.get("kind") === "photo" ? "catalog:manage" : "entries:create");
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.message.startsWith("Authentication") ? 401 : 403 });
    }
    throw error;
  }
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a file to upload." }, { status: 400 });
  if (file.size === 0) return NextResponse.json({ error: "The file is empty." }, { status: 400 });
  if (file.size > MAX_RECEIPT_BYTES) return NextResponse.json({ error: "The file is larger than 3 MB." }, { status: 413 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffReceiptType(bytes);
  if (!type) return NextResponse.json({ error: "Only JPG, PNG, WebP or PDF files are allowed." }, { status: 415 });
  const row = await prisma.receipt.create({
    data: { data: bytes, contentType: type, size: bytes.length, fileName: file.name.slice(0, 120), kind: new URL(req.url).searchParams.get("kind") === "photo" ? "PHOTO" : "RECEIPT", createdById: session.user.id },
    select: { id: true },
  });
  return NextResponse.json({ url: `/api/receipts/${row.id}` });
}
