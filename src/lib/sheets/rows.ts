import { prisma } from "@/lib/prisma";
import { toBusinessDateKey } from "@/lib/business-time";
import { buyerLabel } from "@/lib/walk-in";

/**
 * One sheet row per document event. Sheets are an append-only backup log: an approval appends
 * the entry; a cancellation appends a second row with action CANCELLED (rows are never edited).
 */

type Row = Array<string | number>;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const m = (v: { toFixed(dp: number): string } | null | undefined) => (v ? Number(v.toFixed(2)) : 0);

export const SHEET_HEADERS: Record<string, string[]> = {
  StockIn: ["Action", "Date", "GRN", "Supplier", "Supplier ref", "Lines", "Goods value", "Transport", "Paid", "Method", "Entered by", "Approved by", "Note", "Id"],
  Sale: ["Action", "Date", "Invoice", "Customer", "Lines", "Subtotal", "Discount", "Total", "Paid", "Method", "Entered by", "Approved by", "Note", "Id"],
  SaleReturn: ["Action", "Date", "Return no", "Invoice", "Customer", "Refund", "Value", "Refunded", "Reason", "Entered by", "Approved by", "Id"],
  StockAdjustment: ["Action", "Date", "Adjustment no", "Reason", "Lines", "Detail", "Entered by", "Approved by", "Id"],
  Expense: ["Action", "Date", "Category", "Amount", "Method", "Payee", "Paid by", "Entered by", "Approved by", "Note", "Id"],
  Payment: ["Action", "Date", "Type", "Party", "Invoice", "Amount", "Method", "Reference", "Entered by", "Approved by", "Id"],
  PartnerTransaction: ["Action", "Date", "Partner", "Type", "Amount", "Method", "Entered by", "Approved by", "Note", "Id"],
};

export const SYNC_ENTITIES = Object.keys(SHEET_HEADERS);

const people = { createdBy: { select: { name: true } }, approvedBy: { select: { name: true } } } as const;

/** Builds the sheet row for one job, or null when the entry no longer exists. */
export async function buildSheetRow(entity: string, id: string, action: string, timeZone: string): Promise<Row | null> {
  const day = (d: Date) => toBusinessDateKey(d, timeZone);
  switch (entity) {
    case "StockIn": {
      const e = await prisma.stockIn.findUnique({ where: { id }, include: { ...people, supplier: { select: { name: true } }, _count: { select: { items: true } } } });
      if (!e) return null;
      return [action, day(e.entryDate), s(e.documentNo), e.supplier.name, s(e.supplierRef), e._count.items, m(e.subtotal), m(e.transportCost), m(e.paidAmount), e.paymentMethod, e.createdBy.name, s(e.approvedBy?.name), s(e.note), e.id];
    }
    case "Sale": {
      const e = await prisma.sale.findUnique({ where: { id }, include: { ...people, customer: { select: { name: true, isWalkIn: true } }, _count: { select: { items: true } } } });
      if (!e) return null;
      return [action, day(e.entryDate), s(e.invoiceNo), buyerLabel(e), e._count.items, m(e.subtotal), m(e.discount), m(e.total), m(e.paidAmount), e.paymentMethod, e.createdBy.name, s(e.approvedBy?.name), s(e.note), e.id];
    }
    case "SaleReturn": {
      const e = await prisma.saleReturn.findUnique({ where: { id }, include: { ...people, customer: { select: { name: true, isWalkIn: true } }, sale: { select: { invoiceNo: true, buyerName: true } } } });
      if (!e) return null;
      return [action, day(e.entryDate), s(e.documentNo), s(e.sale.invoiceNo), buyerLabel({ buyerName: e.sale.buyerName, customer: e.customer }), e.refundType, m(e.total), m(e.refundAmount), e.reason, e.createdBy.name, s(e.approvedBy?.name), e.id];
    }
    case "StockAdjustment": {
      const e = await prisma.stockAdjustment.findUnique({ where: { id }, include: { ...people, items: { include: { variant: { select: { sku: true } } } } } });
      if (!e) return null;
      const detail = e.items.map((i) => `${i.variant.sku}${i.batch ? `/${i.batch}` : ""} ${i.bucket.toLowerCase()} ${i.quantity.isPositive() ? "+" : ""}${i.quantity.toString()} pcs`).join("; ");
      return [action, day(e.entryDate), s(e.documentNo), e.reason, e.items.length, detail, e.createdBy.name, s(e.approvedBy?.name), e.id];
    }
    case "Expense": {
      const e = await prisma.expense.findUnique({ where: { id }, include: { ...people, category: { select: { name: true } } } });
      if (!e) return null;
      return [action, day(e.entryDate), e.category.name, m(e.amount), e.method, s(e.payee), s(e.paidBy), e.createdBy.name, s(e.approvedBy?.name), s(e.note), e.id];
    }
    case "Payment": {
      const e = await prisma.payment.findUnique({ where: { id }, include: { ...people, customer: { select: { name: true } }, supplier: { select: { name: true } }, sale: { select: { invoiceNo: true } } } });
      if (!e) return null;
      return [action, day(e.entryDate), e.type, s(e.customer?.name ?? e.supplier?.name), s(e.sale?.invoiceNo), m(e.amount), e.method, s(e.reference), e.createdBy.name, s(e.approvedBy?.name), e.id];
    }
    case "PartnerTransaction": {
      const e = await prisma.partnerTransaction.findUnique({ where: { id }, include: { ...people, partner: { select: { name: true } } } });
      if (!e) return null;
      return [action, day(e.entryDate), e.partner.name, e.type, m(e.amount), e.method, e.createdBy.name, s(e.approvedBy?.name), s(e.note), e.id];
    }
    default:
      return null;
  }
}
