import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { customerBalances } from "@/lib/finance";
import { todayKey } from "@/lib/entries/list-query";
import { assertEditable, dateKeyOf, linesFromItems } from "@/lib/entries/prefill";
import { PageHeader } from "@/components/page-header";
import { SaleForm, type SaleFormValues } from "../sale-form";

export default async function NewSalePage({ searchParams }: { searchParams: Promise<{ edit?: string; customerId?: string }> }) {
  const session = await requirePagePermission("entries:create");
  const { edit, customerId } = await searchParams;

  const [customers, currency, balances] = await Promise.all([
    prisma.customer.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true } }),
    getCurrency(),
    customerBalances(),
  ]);
  // What each customer already owes, shown in the order summary (every role sees customer dues).
  const customerDues: Record<string, number> = {};
  for (const [id, b] of balances) if (b.due.gt(0)) customerDues[id] = b.due.toNumber();

  let initial: SaleFormValues = {
    date: await todayKey(),
    customerId: customerId ?? "",
    paidAmount: "",
    paymentMethod: "CASH",
    note: "",
    lines: [],
  };
  if (edit) {
    const sale = await prisma.sale.findUnique({ where: { id: edit }, include: { items: { orderBy: { id: "asc" } } } });
    assertEditable(sale, session.user.id, `/sales/${edit}`);
    initial = {
      date: await dateKeyOf(sale.entryDate),
      customerId: sale.customerId,
      paidAmount: sale.paidAmount.isZero() ? "" : sale.paidAmount.toFixed(2),
      paymentMethod: sale.paymentMethod,
      note: sale.note ?? "",
      lines: await linesFromItems(sale.items, hasPermission(session.user.role, "catalog:view_cost")),
    };
  }

  return (
    <div className="max-w-7xl">
      <PageHeader back={{ href: "/sales", label: "Back to Sales" }} title={edit ? "Fix and resubmit sale" : "New sale"} description="Price is per piece and defaults to the catalog selling price." />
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
