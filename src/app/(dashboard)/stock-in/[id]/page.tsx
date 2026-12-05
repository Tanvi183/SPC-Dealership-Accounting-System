import Link from "next/link";
import { Banknote, Boxes, Building2, Receipt } from "lucide-react";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { boxNote, formatPieces } from "@/lib/ledger";
import { sum } from "@/lib/money";
import { canSeeCostOf, canSeeEntry } from "@/lib/entries/access";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { PageHeader } from "@/components/page-header";
import { Card, DetailRow, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { WorkflowPanel } from "@/components/entries/workflow-panel";
import { EntryChangeBox } from "@/components/entries/entry-change-box";

export default async function StockInDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const { id } = await params;

  const doc = await prisma.stockIn.findUnique({
    where: { id },
    include: {
      supplier: true,
      items: { orderBy: { id: "asc" }, include: { variant: { select: { sku: true, product: { select: { name: true } } } } } },
      createdBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      cancelledBy: { select: { name: true } },
    },
  });
  if (!doc || !canSeeEntry(viewer, doc)) notFound();
  const currency = await getCurrency();
  const showCost = canSeeCostOf(viewer, doc);
  const isAdmin = hasPermission(session.user.role, "entries:approve");

  const showLanded = showCost && hasPermission(session.user.role, "catalog:view_cost");
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);
  const totalPieces = sum(doc.items.map((i) => i.quantity));
  const owedFromThis = doc.subtotal.minus(doc.paidAmount);
  const singleCompany = (await prisma.supplier.count({ where: { deletedAt: null } })) <= 1;
  const partyLabel = singleCompany ? "Company" : "Supplier";

  return (
    <div className="max-w-6xl space-y-5">
      <PageHeader
        title={doc.documentNo ? `Stock in ${doc.documentNo}` : "Stock in (not yet approved)"}
        description={`${doc.supplier.name} · ${formatDate(doc.entryDate)}${doc.supplierRef ? ` · Invoice ${doc.supplierRef}` : ""}`}
        actions={<StatusBadge status={doc.status} />}
      />

      <EntryChangeBox type="STOCK_IN" id={doc.id} status={doc.status} createdById={doc.createdById} />

      <WorkflowPanel
        type="STOCK_IN"
        id={doc.id}
        status={doc.status}
        canApprove={isAdmin}
        canCancel={hasPermission(session.user.role, "entries:edit_approved")}
        editHref={doc.createdById === session.user.id ? `/stock-in/new?edit=${doc.id}` : undefined}
        rejectReason={doc.rejectReason}
        cancelReason={doc.cancelReason}
      />

      {/* At a glance */}
      <div className={`grid gap-4 ${showCost ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-2"}`}>
        <Tile icon={Boxes} label="Pieces received" value={formatPieces(totalPieces)} hint={`${doc.items.length} product${doc.items.length === 1 ? "" : "s"}`} />
        {showCost ? (
          <>
            <Tile icon={Receipt} label="Goods total" value={money(doc.subtotal)} hint={doc.transportCost.isZero() ? "No transport cost" : `+ ${money(doc.transportCost)} transport`} />
            <Tile icon={Banknote} label="Paid now" value={money(doc.paidAmount)} hint={doc.paidAmount.isZero() ? "Nothing paid with this purchase" : PAYMENT_METHOD_LABEL[doc.paymentMethod]} tone="green" />
            <Tile
              icon={Building2}
              label={`Added to what you owe`}
              value={money(owedFromThis)}
              hint={owedFromThis.gt(0) ? `Owed to ${doc.supplier.name}` : "Fully paid"}
              tone={owedFromThis.gt(0) ? "amber" : "green"}
            />
          </>
        ) : (
          <Tile icon={Building2} label={partyLabel} value={doc.supplier.name} hint={doc.supplierRef ? `Invoice ${doc.supplierRef}` : undefined} />
        )}
      </div>

      {/* Products */}
      <Card title="Products received">
        <Table
          head={
            <tr>
              <th className={th}>Product</th>
              <th className={th}>Batch</th>
              <th className={`${th} text-right`}>Quantity</th>
              {showCost && <th className={`${th} text-right`}>Cost / pc</th>}
              {showLanded && (
                <th className={`${th} text-right`} title="Cost per piece including its share of transport">
                  Landed / pc
                </th>
              )}
              {showCost && <th className={`${th} text-right`}>Line total</th>}
            </tr>
          }
        >
          {doc.items.map((i) => {
            const boxes = boxNote(i.quantity, { unitsPerBox: i.unitsPerBox });
            return (
              <tr key={i.id}>
                <td className={td}>
                  <span className="block font-medium text-slate-900">{i.variant.product.name}</span>
                  <span className="font-mono text-xs text-slate-500">{i.variant.sku}</span>
                </td>
                <td className={td}>{i.batch ? <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{i.batch}</span> : "—"}</td>
                <td className={tdNum}>
                  <span className="font-semibold">{formatPieces(i.quantity)}</span>
                  {boxes && <span className="block text-xs text-slate-500">{boxes}</span>}
                </td>
                {showCost && <td className={tdNum}>{money(i.unitPrice)}</td>}
                {showLanded && <td className={`${tdNum} text-slate-600`}>{i.landedUnitCost ? money(i.landedUnitCost) : <span className="text-xs text-slate-400">on approval</span>}</td>}
                {showCost && <td className={`${tdNum} font-semibold`}>{money(i.lineTotal)}</td>}
              </tr>
            );
          })}
          <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
            <td className={td} colSpan={2}>
              Total
            </td>
            <td className={tdNum}>{formatPieces(totalPieces)}</td>
            {showCost && <td className={tdNum}></td>}
            {showLanded && <td className={tdNum}></td>}
            {showCost && <td className={tdNum}>{money(doc.subtotal)}</td>}
          </tr>
        </Table>
      </Card>

      <div className="grid gap-5 md:grid-cols-2">
        <Card title="Payment">
          <dl>
            <DetailRow label={partyLabel}>
              <Link href={singleCompany ? "/company" : `/suppliers/${doc.supplierId}`} className="font-medium text-indigo-700 hover:underline">
                {doc.supplier.name}
              </Link>
            </DetailRow>
            {doc.supplierRef && <DetailRow label={`${partyLabel} invoice no.`}>{doc.supplierRef}</DetailRow>}
            {showCost && (
              <>
                <DetailRow label="Goods total">{money(doc.subtotal)}</DetailRow>
                <DetailRow label="Transport / unloading">{money(doc.transportCost)}</DetailRow>
                <DetailRow label="Total cost of this stock">
                  <span className="font-semibold">{money(doc.subtotal.plus(doc.transportCost))}</span>
                </DetailRow>
                <DetailRow label={`Paid now (${PAYMENT_METHOD_LABEL[doc.paymentMethod]})`}>{money(doc.paidAmount)}</DetailRow>
                <DetailRow label="Added to what you owe">
                  <span className={owedFromThis.gt(0) ? "font-semibold text-amber-700" : "font-semibold text-emerald-700"}>{money(owedFromThis)}</span>
                </DetailRow>
              </>
            )}
          </dl>
          {showCost && !doc.transportCost.isZero() && (
            <p className="mt-3 text-xs text-slate-500">Transport is your own cost: it raises the landed cost of the stock but is not owed to the {partyLabel.toLowerCase()}.</p>
          )}
        </Card>
        <Card title="History">
          <dl>
            <DetailRow label="Entered by">{doc.createdBy.name} · {formatDateTime(doc.createdAt)}</DetailRow>
            {doc.approvedBy && doc.approvedAt && <DetailRow label="Approved by">{doc.approvedBy.name} · {formatDateTime(doc.approvedAt)}</DetailRow>}
            {doc.cancelledBy && doc.cancelledAt && <DetailRow label="Cancelled by">{doc.cancelledBy.name} · {formatDateTime(doc.cancelledAt)}</DetailRow>}
          </dl>
          {doc.note && (
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <span className="block text-xs font-semibold uppercase tracking-wide text-amber-700">Note</span>
              {doc.note}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function Tile({
  icon: Icon,
  label,
  value,
  hint,
  tone,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  hint?: string;
  tone?: "green" | "amber";
}) {
  const color = tone === "green" ? "text-emerald-700" : tone === "amber" ? "text-amber-700" : "text-slate-900";
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
      <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-slate-500">
        <Icon className="h-3.5 w-3.5" /> {label}
      </p>
      <p className={`mt-1 truncate text-xl font-semibold tabular-nums ${color}`}>{value}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
