import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency } from "@/lib/format";
import { customerBalances, supplierBalances } from "@/lib/finance";
import { invoiceDues } from "@/lib/balances";
import { todayKey } from "@/lib/entries/list-query";
import { assertEditable, dateKeyOf } from "@/lib/entries/prefill";
import { PageHeader } from "@/components/page-header";
import { PaymentForm, type PaymentFormValues } from "../payment-form";

export default async function NewPaymentPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; type?: string; partyId?: string; saleId?: string }>;
}) {
  const session = await requirePagePermission("entries:create");
  const sp = await searchParams;
  const canCost = hasPermission(session.user.role, "catalog:view_cost");

  const [customers, suppliers, cBal, sBal, openSales, currency] = await Promise.all([
    prisma.customer.findMany({ where: { deletedAt: null, isWalkIn: false }, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true } }),
    prisma.supplier.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true } }),
    customerBalances(),
    canCost ? supplierBalances() : Promise.resolve(new Map()),
    prisma.sale.findMany({
      where: { status: "APPROVED", customer: { deletedAt: null } },
      orderBy: { entryDate: "desc" },
      take: 2000,
      select: { id: true, invoiceNo: true, customerId: true, total: true, paidAmount: true },
    }),
    getCurrency(),
  ]);

  // Only invoices that still have something due (plus the one already chosen, when fixing an entry).
  const dues = await invoiceDues(prisma, openSales);
  let keepSaleId = sp.saleId;
  if (sp.edit) keepSaleId = (await prisma.payment.findUnique({ where: { id: sp.edit }, select: { saleId: true } }))?.saleId ?? keepSaleId;
  const invoices: Record<string, Array<{ id: string; label: string; due: number }>> = {};
  for (const s of openSales) {
    const due = dues.get(s.id);
    if (!(due && due.gt(0)) && s.id !== keepSaleId) continue;
    (invoices[s.customerId] ??= []).push({
      id: s.id,
      label: `${s.invoiceNo} · due ${formatCurrency(due && due.gt(0) ? due : 0, currency)} of ${formatCurrency(s.total, currency)}`,
      due: due && due.gt(0) ? due.toNumber() : 0,
    });
  }

  // Current balance per party for the summary: customer dues (all roles), company payable (cost roles only).
  const balances: Record<string, number> = {};
  for (const [id, b] of cBal) balances[id] = b.due.toNumber();
  for (const [id, b] of sBal) balances[id] = b.payable.toNumber();

  let initial: PaymentFormValues = {
    date: await todayKey(),
    type: sp.type === "SUPPLIER_OUT" ? "SUPPLIER_OUT" : "CUSTOMER_IN",
    // Paying a supplier when there is only one: pick it for you.
    partyId: sp.partyId ?? (sp.type === "SUPPLIER_OUT" && suppliers.length === 1 ? suppliers[0]!.id : ""),
    saleId: sp.saleId ?? "",
    amount: "",
    discount: "",
    discountReason: "",
    method: "CASH",
    reference: "",
    note: "",
  };
  if (sp.edit) {
    const doc = await prisma.payment.findUnique({ where: { id: sp.edit } });
    assertEditable(doc, session.user.id, `/payments/${sp.edit}`);
    initial = {
      date: await dateKeyOf(doc.entryDate),
      type: doc.type,
      partyId: doc.customerId ?? doc.supplierId ?? "",
      saleId: doc.saleId ?? "",
      amount: doc.amount.toFixed(2),
      discount: doc.discount.gt(0) ? doc.discount.toFixed(2) : "",
      discountReason: doc.discountReason ?? "",
      method: doc.method,
      reference: doc.reference ?? "",
      note: doc.note ?? "",
    };
  }

  return (
    <div>
      <PageHeader back={{ href: "/payments", label: "Back to Payments" }} title={sp.edit ? "Fix and resubmit payment" : "New payment"} description="Money received from a customer, or paid to the company." />
      <PaymentForm
        initial={initial}
        customers={customers.map((c) => {
          const due = cBal.get(c.id)?.due;
          return { value: c.id, label: c.name, hint: due && !due.isZero() ? `due ${formatCurrency(due, currency)}` : c.phone ?? undefined };
        })}
        suppliers={suppliers.map((s) => {
          const payable = sBal.get(s.id)?.payable;
          return { value: s.id, label: s.name, hint: payable && !payable.isZero() ? (payable.gt(0) ? `payable ${formatCurrency(payable, currency)}` : `advance ${formatCurrency(payable.negated(), currency)}`) : s.phone ?? undefined };
        })}
        invoices={invoices}
        balances={balances}
        currency={currency}
        editId={sp.edit}
        isAdmin={session.user.role === "ADMIN"}
        canDiscount={hasPermission(session.user.role, "payments:give_discount")}
      />
    </div>
  );
}
