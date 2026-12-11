import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { customerBalances } from "@/lib/finance";
import { todayKey } from "@/lib/entries/list-query";
import { assertEditable, dateKeyOf, linesFromItems } from "@/lib/entries/prefill";
import { PageHeader } from "@/components/page-header";
import { accountCustomers } from "@/lib/walk-in";
import { RETAIL_SALES } from "@/lib/features";
import { SaleForm, type SaleFormValues } from "../sale-form";

export default async function NewSalePage({ searchParams }: { searchParams: Promise<{ edit?: string; customerId?: string }> }) {
  const session = await requirePagePermission("entries:create");
  const { edit, customerId } = await searchParams;

  const [customers, currency, balances] = await Promise.all([
    prisma.customer.findMany({ where: { deletedAt: null, ...accountCustomers }, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true } }),
    getCurrency(),
    customerBalances(),
  ]);
  // What each customer already owes, shown in the order summary (every role sees customer dues).
  const customerDues: Record<string, number> = {};
  for (const [id, b] of balances) if (b.due.gt(0)) customerDues[id] = b.due.toNumber();

  let initial: SaleFormValues = {
    date: await todayKey(),
    walkIn: false,
    customerId: customerId ?? "",
    buyerName: "",
    buyerPhone: "",
    buyerAddress: "",
    paidAmount: "",
    paymentMethod: "CASH",
    note: "",
    lines: [],
  };
  // The Admin may correct an approved invoice in place; anyone else only fixes their own rejected sale.
  const editSale = edit
    ? await prisma.sale.findUnique({ where: { id: edit }, include: { items: { orderBy: { id: "asc" } }, customer: { select: { isWalkIn: true } } } })
    : null;
  const editApproved = Boolean(editSale && editSale.status === "APPROVED" && hasPermission(session.user.role, "entries:edit_approved"));
  if (editApproved && editSale) {
    // Its due is already counted: show the customer's due without this invoice.
    const left = editSale.total.minus(editSale.paidAmount).toNumber();
    const rest = (customerDues[editSale.customerId] ?? 0) - left;
    if (rest > 0) customerDues[editSale.customerId] = rest;
    else delete customerDues[editSale.customerId];
  }
  if (edit) {
    const sale = editSale;
    if (!editApproved) assertEditable(sale, session.user.id, `/sales/${edit}`);
    if (!sale) return null;
    initial = {
      date: await dateKeyOf(sale.entryDate),
      walkIn: sale.customer.isWalkIn,
      customerId: sale.customer.isWalkIn ? "" : sale.customerId,
      buyerName: sale.buyerName ?? "",
      buyerPhone: sale.buyerPhone ?? "",
      buyerAddress: sale.buyerAddress ?? "",
      paidAmount: sale.paidAmount.isZero() ? "" : sale.paidAmount.toFixed(2),
      paymentMethod: sale.paymentMethod,
      note: sale.note ?? "",
      lines: await linesFromItems(sale.items, hasPermission(session.user.role, "catalog:view_cost")),
    };
    if (editApproved) {
      // Its pieces left stock when it was approved: count them back as available while editing.
      for (const line of initial.lines) {
        const sold = sale.items.find((i) => i.variantId === line.variant?.id && i.batch === line.batch);
        if (!line.variant || !sold) continue;
        const pcs = sold.quantity.toNumber();
        const batches = line.variant.batches.some((b) => b.batch === sold.batch)
          ? line.variant.batches.map((b) => (b.batch === sold.batch ? { ...b, quantity: b.quantity + pcs } : b))
          : [...line.variant.batches, { batch: sold.batch, quantity: pcs }];
        line.variant = { ...line.variant, available: line.variant.available + pcs, batches };
      }
    }
  }

  return (
    <div>
      <PageHeader
        back={{ href: "/sales", label: "Back to Sales" }}
        title={editApproved ? `Edit invoice ${editSale?.invoiceNo ?? ""}` : edit ? "Fix and resubmit sale" : "New sale"}
        description={
          editApproved
            ? "Correct this approved invoice. It keeps its invoice number; stock and the customer's due are recalculated when you save."
            : RETAIL_SALES ? "Sell to a shop customer account, or a retail walk-in buyer." : "Sell to a shop customer account."
        }
      />
      <SaleForm
        initial={initial}
        customers={customers.map((c) => ({ value: c.id, label: c.name, hint: c.phone ?? undefined }))}
        customerDues={customerDues}
        currency={currency}
        editId={edit}
        editApproved={editApproved}
        isAdmin={session.user.role === "ADMIN"}
      />
    </div>
  );
}
