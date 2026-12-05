import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { todayKey } from "@/lib/entries/list-query";
import { assertEditable, dateKeyOf, linesFromItems } from "@/lib/entries/prefill";
import { PageHeader } from "@/components/page-header";
import { AdjustmentForm, type AdjustmentFormValues } from "../adjustment-form";

export default async function NewAdjustmentPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const session = await requirePagePermission("entries:create");
  const { edit } = await searchParams;
  const currency = await getCurrency();
  let initial: AdjustmentFormValues = { date: await todayKey(), reason: "", note: "", lines: [] };
  if (edit) {
    const doc = await prisma.stockAdjustment.findUnique({ where: { id: edit }, include: { items: { orderBy: { id: "asc" } } } });
    assertEditable(doc, session.user.id, `/stock-adjustments/${edit}`);
    initial = {
      date: await dateKeyOf(doc.entryDate),
      reason: doc.reason,
      note: doc.note ?? "",
      lines: await linesFromItems(doc.items, hasPermission(session.user.role, "catalog:view_cost")),
    };
  }
  return (
    <div className="max-w-5xl">
      <PageHeader back={{ href: "/stock-adjustments", label: "Back to Adjustments" }} title={edit ? "Fix and resubmit adjustment" : "New stock adjustment"} description="Quantities in boxes or pieces (stored as whole pieces)." />
      <AdjustmentForm initial={initial} currency={currency} editId={edit} isAdmin={session.user.role === "ADMIN"} />
    </div>
  );
}
