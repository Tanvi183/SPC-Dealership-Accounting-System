import { NextResponse, type NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth-guards";
import { AuthorizationError } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { canSeeEntry } from "@/lib/entries/access";
import { formatCurrency, formatDate } from "@/lib/format";
import { formatPieces } from "@/lib/ledger";
import { buildInvoicePdf } from "@/lib/export/pdf";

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
  const currency = setting?.currency === "USD" ? "USD" : "BDT";
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);

  const pdf = buildInvoicePdf({
    business: setting?.businessName ?? "SPC Dealership",
    address: setting?.address,
    phone: setting?.phone,
    invoiceNo: sale.invoiceNo,
    date: formatDate(sale.entryDate),
    status: sale.status === "CANCELLED" ? "CANCELLED" : undefined,
    customer: { name: sale.customer.name, phone: sale.customer.phone, address: sale.customer.address },
    items: sale.items.map((i) => ({
      product: `${i.variant.sku} ${i.variant.product.name}`,
      batch: i.batch || "-",
      qty: formatPieces(i.quantity),
      rate: money(i.unitPrice),
      discount: i.discount.isZero() ? "-" : money(i.discount),
      total: money(i.lineTotal),
    })),
    subtotal: money(sale.subtotal),
    discount: money(sale.discount),
    total: money(sale.total),
    paid: money(sale.paidAmount),
    due: money(sale.total.minus(sale.paidAmount)),
    note: sale.note,
  });
  return new NextResponse(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${sale.invoiceNo}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
