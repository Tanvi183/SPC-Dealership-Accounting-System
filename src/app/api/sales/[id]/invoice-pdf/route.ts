import { NextResponse, type NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { canSeeEntry } from "@/lib/entries/access";
import { formatDate } from "@/lib/format";
import { buildInvoicePdf } from "@/lib/export/pdf";
import { netOfApprovedReturns } from "@/lib/sale-returns";
import { buildInvoiceView } from "@/lib/invoice";
import { invoiceSettlement } from "@/lib/balances";

export const dynamic = "force-dynamic";

/** GET /api/sales/:id/invoice-pdf → the invoice as a PDF file. Same visibility rules as the page; never shows cost. */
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
  const [sale, setting] = await Promise.all([
    prisma.sale.findUnique({
      where: { id },
      include: {
        customer: true,
        items: { orderBy: { id: "asc" }, include: { variant: { select: { sku: true, product: { select: { name: true } } } } } },
      },
    }),
    prisma.setting.findUnique({ where: { id: "default" } }),
  ]);
  if (!sale || !sale.invoiceNo || !canSeeEntry({ id: session.user.id, role: session.user.role }, sale)) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }

  const net = await netOfApprovedReturns(prisma, sale);
  const settlement = await invoiceSettlement(prisma, sale.id);
  const pdf = buildInvoicePdf(buildInvoiceView({ ...sale, ...net, settlement, invoiceNo: sale.invoiceNo, date: formatDate(sale.entryDate) }, setting));
  return new NextResponse(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${sale.invoiceNo}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
