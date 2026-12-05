import { requirePagePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { todayKey } from "@/lib/entries/list-query";
import { assertEditable, dateKeyOf } from "@/lib/entries/prefill";
import { PageHeader } from "@/components/page-header";
import { PartnerTxForm, type PartnerTxValues } from "../tx-form";

export default async function NewPartnerTxPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const session = await requirePagePermission("partners:manage");
  const { edit } = await searchParams;
  const [partners, currency] = await Promise.all([
    prisma.partner.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    getCurrency(),
  ]);
  let initial: PartnerTxValues = { date: await todayKey(), partnerId: "", type: "CAPITAL_IN", amount: "", method: "CASH", note: "" };
  if (edit) {
    const doc = await prisma.partnerTransaction.findUnique({ where: { id: edit } });
    assertEditable(doc, session.user.id, `/partners/transactions/${edit}`);
    initial = {
      date: await dateKeyOf(doc.entryDate),
      partnerId: doc.partnerId,
      type: doc.type,
      amount: doc.amount.toFixed(2),
      method: doc.method,
      note: doc.note ?? "",
    };
  }
  return (
    <div className="max-w-3xl">
      <PageHeader back={{ href: "/partners", label: "Back to Partners" }} title="Partner capital / withdrawal / dividend" />
      {partners.length === 0 ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Add a partner on the Partners page first.</p>
      ) : (
        <PartnerTxForm initial={initial} partners={partners} currency={currency} editId={edit} />
      )}
    </div>
  );
}
