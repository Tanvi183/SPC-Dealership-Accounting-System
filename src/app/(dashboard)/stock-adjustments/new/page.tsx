import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { todayKey } from "@/lib/entries/list-query";
import { assertEditable, dateKeyOf, linesFromItems } from "@/lib/entries/prefill";
import { PageHeader } from "@/components/page-header";
import { SCENARIOS, SCENARIO_KEYS, type Scenario } from "@/lib/adjustment-scenarios";
import { AdjustmentForm, type AdjustmentFormValues } from "../adjustment-form";

export default async function NewAdjustmentPage({ searchParams }: { searchParams: Promise<{ edit?: string; opening?: string; kind?: string }> }) {
  const session = await requirePagePermission("entries:create");
  const { edit, opening, kind } = await searchParams;
  const currency = await getCurrency();
  const isOpening = opening === "1";
  // A situation can be picked by link (?kind=REPLACED); a new adjustment starts on "Damaged in stock".
  const scenario: Scenario = SCENARIO_KEYS.includes(kind as Scenario) ? (kind as Scenario) : "DAMAGED";
  let initial: AdjustmentFormValues = {
    date: await todayKey(),
    kind: isOpening ? "OPENING" : scenario,
    reason: isOpening ? "Opening stock" : SCENARIOS[scenario].reason,
    note: "",
    lines: [],
  };
  if (edit) {
    const doc = await prisma.stockAdjustment.findUnique({ where: { id: edit }, include: { items: { orderBy: { id: "asc" } } } });
    assertEditable(doc, session.user.id, `/stock-adjustments/${edit}`);
    initial = {
      date: await dateKeyOf(doc.entryDate),
      // Saved lines come back as they are: free lines, so nothing is paired twice.
      kind: doc.isOpening ? "OPENING" : "CUSTOM",
      reason: doc.reason,
      note: doc.note ?? "",
      lines: await linesFromItems(doc.items, hasPermission(session.user.role, "catalog:view_cost")),
    };
  }
  return (
    <div>
      <PageHeader back={{ href: "/stock-adjustments", label: "Back to Adjustments" }} title={edit ? "Fix and resubmit adjustment" : isOpening ? "Enter opening stock" : "New stock adjustment"} description={isOpening ? "Record the stock you already have, so stock and its value start right." : "Choose what happened; the right stock lines are made for you. Stock changes when it is approved."} />
      <AdjustmentForm initial={initial} currency={currency} editId={edit} isAdmin={session.user.role === "ADMIN"} />
    </div>
  );
}
