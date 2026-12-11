import Link from "next/link";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { todayKey } from "@/lib/entries/list-query";
import { assertEditable, dateKeyOf, linesFromItems } from "@/lib/entries/prefill";
import { PageHeader } from "@/components/page-header";
import { supplierBalances } from "@/lib/finance";
import { StockInForm, type StockInFormValues, type SupplierAccount } from "../stock-in-form";
import { newCost } from "../cost-row";

export default async function NewStockInPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const session = await requirePagePermission("entries:create");
  const { edit } = await searchParams;
  const canViewCost = hasPermission(session.user.role, "catalog:view_cost");
  // The Admin may correct an approved delivery in place; anyone else only fixes their own rejected one.
  const editDoc = edit
    ? await prisma.stockIn.findUnique({ where: { id: edit }, include: { items: { orderBy: { id: "asc" } }, expenses: { orderBy: { createdAt: "asc" } } } })
    : null;
  const editApproved = Boolean(editDoc && editDoc.status === "APPROVED" && hasPermission(session.user.role, "entries:edit_approved"));

  const [suppliers, currency, categories] = await Promise.all([
    prisma.supplier.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true, creditLimit: true, paymentTermsDays: true } }),
    getCurrency(),
    prisma.expenseCategory.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);

  // What is already owed to the company (and its credit limit): only for roles that may see cost.
  let accounts: Record<string, SupplierAccount> | undefined;
  if (canViewCost && suppliers.length) {
    const balances = await supplierBalances(suppliers.map((s) => s.id));
    accounts = {};
    for (const s of suppliers) accounts[s.id] = { owed: balances.get(s.id)?.payable.toNumber() ?? 0, creditLimit: s.creditLimit.toNumber(), termsDays: s.paymentTermsDays };
    // Editing an approved delivery: the balance already counts it, so show it without this entry.
    if (editApproved && editDoc && accounts[editDoc.supplierId]) {
      accounts[editDoc.supplierId]!.owed -= editDoc.subtotal.minus(editDoc.paidAmount).minus(editDoc.discount).toNumber();
    }
  }

  let initial: StockInFormValues = {
    date: await todayKey(),
    // With only one supplier there is nothing to choose, so it is picked for you.
    supplierId: suppliers.length === 1 ? suppliers[0]!.id : "",
    supplierRef: "",
    costs: [],
    paidAmount: "",
    discount: "",
    paymentMethod: "CASH",
    note: "",
    lines: [],
  };

  if (edit) {
    const doc = editDoc;
    if (!editApproved) assertEditable(doc, session.user.id, `/stock-in/${edit}`);
    if (!doc) return null;
    initial = {
      date: await dateKeyOf(doc.entryDate),
      supplierId: doc.supplierId,
      supplierRef: doc.supplierRef ?? "",
      costs: [
        ...doc.expenses.map((e) => ({ ...newCost(), categoryId: e.categoryId, amount: e.amount.toFixed(2), method: e.method, payee: e.payee ?? "" })),
        // An older stock-in kept its transport as one figure: offer it as a cost to categorise.
        ...(doc.transportCost.isZero() ? [] : [{ ...newCost(), amount: doc.transportCost.toFixed(2) }]),
      ],
      paidAmount: doc.paidAmount.isZero() ? "" : doc.paidAmount.toFixed(2),
      discount: doc.discount.isZero() ? "" : doc.discount.toFixed(2),
      paymentMethod: doc.paymentMethod,
      note: doc.note ?? "",
      // The Manager typed these prices, so showing them back is fine.
      lines: await linesFromItems(doc.items, canViewCost),
    };
  }

  return (
    <div>
      <PageHeader back={{ href: "/stock-in", label: "Back to Stock In" }}
        title={editApproved ? `Edit stock in ${editDoc?.documentNo ?? ""}` : edit ? "Fix and resubmit stock in" : "New stock in"}
        description={
          editApproved
            ? "Correct this approved delivery. It keeps its GRN number; stock, cost per piece and the company balance are recalculated when you save."
            : "Record a delivery from the company. Type the sq ft (or pieces): the pieces are worked out for you. Stock goes up when it is approved."
        }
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
          accounts={accounts}
          categories={categories.map((c) => ({ value: c.id, label: c.name }))}
          currency={currency}
          editId={edit}
          editApproved={editApproved}
          isAdmin={session.user.role === "ADMIN"}
          today={await todayKey()}
        />
      )}
    </div>
  );
}
