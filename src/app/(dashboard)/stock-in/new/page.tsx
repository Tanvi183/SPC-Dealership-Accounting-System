import Link from "next/link";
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
      <PageHeader back={{ href: "/stock-in", label: "Back to Stock In" }}
        title={edit ? "Fix and resubmit stock in" : "New stock in"}
        description="Quantities in boxes or pieces (stored as whole pieces). Cost is per piece."
      />
      {suppliers.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <span>
            <strong>No company set up yet.</strong>{" "}
            {session.user.role === "ADMIN"
              ? "Add the company you buy from first; stock-in will then use it automatically."
              : "Ask the Admin to set up the company first."}
          </span>
          {session.user.role === "ADMIN" && (
            <Link href="/company" className="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800">
              Set up company
            </Link>
          )}
        </div>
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
