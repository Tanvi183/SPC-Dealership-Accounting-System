import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { todayKey } from "@/lib/entries/list-query";
import { assertEditable, dateKeyOf } from "@/lib/entries/prefill";
import { PageHeader } from "@/components/page-header";
import { ExpenseForm, type ExpenseFormValues } from "../expense-form";

export default async function NewExpensePage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const session = await requirePagePermission("entries:create");
  const { edit } = await searchParams;
  // A new expense is entered in the pop-up on the Expenses page; this page only fixes a rejected one.
  if (!edit) redirect("/expenses?new=1");
  const [categories, currency] = await Promise.all([
    prisma.expenseCategory.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    getCurrency(),
  ]);
  let initial: ExpenseFormValues = { date: await todayKey(), categoryId: "", amount: "", method: "CASH", paidBy: "", payee: "", receiptUrl: "", note: "" };
  if (edit) {
    const doc = await prisma.expense.findUnique({ where: { id: edit } });
    assertEditable(doc, session.user.id, `/expenses/${edit}`);
    initial = {
      date: await dateKeyOf(doc.entryDate),
      categoryId: doc.categoryId,
      amount: doc.amount.toFixed(2),
      method: doc.method,
      paidBy: doc.paidBy ?? "",
      payee: doc.payee ?? "",
      receiptUrl: doc.receiptUrl ?? "",
      note: doc.note ?? "",
    };
  }
  return (
    <div className="max-w-3xl">
      <PageHeader back={{ href: `/expenses/${edit}`, label: "Back to expense" }} title="Fix and resubmit expense" />
      <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <ExpenseForm initial={initial} categories={categories} currency={currency} editId={edit} isAdmin={session.user.role === "ADMIN"} />
      </div>
    </div>
  );
}
