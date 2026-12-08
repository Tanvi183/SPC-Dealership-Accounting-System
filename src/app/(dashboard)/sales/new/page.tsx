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
  if (edit) {
    const sale = await prisma.sale.findUnique({ where: { id: edit }, include: { items: { orderBy: { id: "asc" } }, customer: { select: { isWalkIn: true } } } });
    assertEditable(sale, session.user.id, `/sales/${edit}`);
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
  }

  return (
    <div>
      <PageHeader back={{ href: "/sales", label: "Back to Sales" }} title={edit ? "Fix and resubmit sale" : "New sale"} description={RETAIL_SALES ? "Sell to a shop customer account, or a retail walk-in buyer." : "Sell to a shop customer account."} />
      <SaleForm
        initial={initial}
        customers={customers.map((c) => ({ value: c.id, label: c.name, hint: c.phone ?? undefined }))}
        customerDues={customerDues}
        currency={currency}
        editId={edit}
        isAdmin={session.user.role === "ADMIN"}
      />
    </div>
  );
}
