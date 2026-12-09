import Link from "next/link";
import { notFound } from "next/navigation";
import { PurgeButton, RestoreButton } from "../restore-button";
import { ARCHIVE_HOME } from "../archive-table";
import type { EntryStatus } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { formatPieces } from "@/lib/ledger";
import { dec } from "@/lib/money";
import { ARCHIVE_KIND_LABEL, getArchiveRow } from "@/lib/archive";
import { PageHeader } from "@/components/page-header";
import { Card, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";

export default async function ArchiveItemPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePagePermission("history:view_all");
  const { id } = await params;
  const row = await getArchiveRow(id);
  if (!row) notFound();

  const variantIds = [...new Set(row.lines.map((l) => l.variantId))];
  const [currency, variants, customer, supplier] = await Promise.all([
    getCurrency(),
    variantIds.length
      ? prisma.variant.findMany({ where: { id: { in: variantIds } }, select: { id: true, sku: true, product: { select: { name: true } } } })
      : Promise.resolve([]),
    row.kind === "Sale" && row.partyId ? prisma.customer.findUnique({ where: { id: row.partyId }, select: { name: true } }) : null,
    row.kind === "StockIn" && row.partyId ? prisma.supplier.findUnique({ where: { id: row.partyId }, select: { name: true } }) : null,
  ]);
  const byId = new Map(variants.map((v) => [v.id, v]));
  const party = row.kind === "Sale" ? (row.partyName ?? customer?.name) : row.kind === "StockIn" ? supplier?.name : null;

  const facts: Array<[string, React.ReactNode]> = [
    ["Type", ARCHIVE_KIND_LABEL[row.kind]],
    ...(row.detail && row.kind === "MoneyEntry" ? ([["Where", row.detail]] as Array<[string, React.ReactNode]>) : []),
    ...(party ? ([[row.kind === "Sale" ? "Customer" : "Supplier", party]] as Array<[string, React.ReactNode]>) : []),
    ["Entry date", formatDate(row.entryDate)],
    ["Amount", row.amount ? formatCurrency(row.amount, currency) : "—"],
    ...(row.status ? ([["Status then", <StatusBadge key="s" status={row.status as EntryStatus} />]] as Array<[string, React.ReactNode]>) : []),
    ["Deleted on", formatDateTime(row.deletedAt)],
    ["Deleted by", row.deletedBy],
    ...(row.note ? ([["Note", row.note]] as Array<[string, React.ReactNode]>) : []),
  ];

  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader
        back={{ href: ARCHIVE_HOME[row.kind], label: "Back to Archive" }}
        title={row.reference}
        description={row.restored ? "Deleted, then restored. This is the copy kept at deletion." : "Deleted. This is a read-only copy; it no longer counts anywhere."}
        actions={
          <div className="flex flex-wrap gap-2">
            {row.restored ? (
              <Link href={row.restored.href} className="inline-flex items-center rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-100">
                Restored {formatDate(row.restored.at)}: open it →
              </Link>
            ) : (
              session.user.role === "ADMIN" && <RestoreButton archiveId={row.id} kind={row.kind} reference={row.reference} labelled />
            )}
            {session.user.role === "ADMIN" && <PurgeButton archiveId={row.id} reference={row.reference} labelled after={ARCHIVE_HOME[row.kind]} />}
          </div>
        }
      />
      <Card title="Details">
        <dl className="grid gap-x-6 gap-y-3 p-4 text-sm sm:grid-cols-2">
          {facts.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 border-b border-slate-100 pb-2">
              <dt className="text-slate-500">{k}</dt>
              <dd className="text-right font-medium text-slate-900">{v}</dd>
            </div>
          ))}
        </dl>
      </Card>
      {row.lines.length > 0 && (
        <Card title="Items">
          <div className="p-4">
            <Table
              head={
                <tr>
                  <th className={th}>SKU</th>
                  <th className={th}>Product</th>
                  <th className={th}>Batch</th>
                  <th className={`${th} text-right`}>Pieces</th>
                  <th className={`${th} text-right`}>Price</th>
                  <th className={`${th} text-right`}>Total</th>
                </tr>
              }
            >
              {row.lines.map((l, i) => {
                const v = byId.get(l.variantId);
                return (
                  <tr key={i}>
                    <td className={`${td} font-mono text-xs`}>{v?.sku ?? "—"}</td>
                    <td className={td}>{v?.product.name ?? "(product removed)"}</td>
                    <td className={td}>{l.batch || "—"}</td>
                    <td className={tdNum}>{formatPieces(dec(l.quantity))}</td>
                    <td className={tdNum}>{formatCurrency(l.unitPrice, currency)}</td>
                    <td className={tdNum}>{formatCurrency(l.lineTotal, currency)}</td>
                  </tr>
                );
              })}
            </Table>
          </div>
        </Card>
      )}
    </div>
  );
}
