import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { todayKey } from "@/lib/entries/list-query";
import { assertEditable, dateKeyOf, linesFromItems } from "@/lib/entries/prefill";
import { PageHeader } from "@/components/page-header";
import { StockInForm, type StockInFormValues } from "../stock-in-form";

export default async function NewStockInPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const session = await requirePagePermission("entries:create");
  const { edit } = await searchParams;
  const canViewCost = hasPermission(session.user.role, "catalog:view_cost");

  const [suppliers, currency] = await Promise.all([
    prisma.supplier.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true } }),
    getCurrency(),
  ]);

  let initial: StockInFormValues = {
    date: await todayKey(),
    // With only one supplier there is nothing to choose, so it is picked for you.
    supplierId: suppliers.length === 1 ? suppliers[0]!.id : "",
    supplierRef: "",
    transportCost: "",
    paidAmount: "",
    paymentMethod: "CASH",
    note: "",
    lines: [],
  };

  if (edit) {
    const doc = await prisma.stockIn.findUnique({ where: { id: edit }, include: { items: { orderBy: { id: "asc" } } } });
    assertEditable(doc, session.user.id, `/stock-in/${edit}`);
    initial = {
      date: await dateKeyOf(doc.entryDate),
      supplierId: doc.supplierId,
      supplierRef: doc.supplierRef ?? "",
      transportCost: doc.transportCost.isZero() ? "" : doc.transportCost.toFixed(2),
      paidAmount: doc.paidAmount.isZero() ? "" : doc.paidAmount.toFixed(2),
      paymentMethod: doc.paymentMethod,
      note: doc.note ?? "",
      // The Manager typed these prices, so showing them back is fine.
      lines: await linesFromItems(doc.items, canViewCost),
    };
  }

  return (
    <div className="max-w-5xl">
      <PageHeader
        title={edit ? "Fix and resubmit stock in" : "New stock in"}
        description="Quantities in boxes or pieces (stored as whole pieces). Cost is per piece."
      />
      {suppliers.length === 0 ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          No suppliers yet. {session.user.role === "ADMIN" ? "Add one on the Suppliers page first." : "Ask the Admin to add the supplier first."}
        </p>
      ) : (
        <StockInForm
          initial={initial}
          suppliers={suppliers.map((s) => ({ value: s.id, label: s.name, hint: s.phone ?? undefined }))}
          currency={currency}
          editId={edit}
          isAdmin={session.user.role === "ADMIN"}
        />
      )}
    </div>
  );
}
