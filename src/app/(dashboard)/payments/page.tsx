import Link from "next/link";
import { Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { visibleEntriesWhere, visiblePaymentsWhere } from "@/lib/entries/access";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams } from "@/lib/entries/list-query";
import { PageHeader } from "@/components/page-header";
import { FilterBar, LinkButton, Pager, Stat, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";

export default async function PaymentsListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const p = readListParams(await searchParams);
  const type = p.raw.type === "CUSTOMER_IN" || p.raw.type === "SUPPLIER_OUT" ? p.raw.type : undefined;
  const where: Prisma.PaymentWhereInput = {
    AND: [visibleEntriesWhere(viewer), visiblePaymentsWhere(viewer)],
    ...(p.status ? { status: p.status } : {}),
    ...(type ? { type } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q
      ? {
          OR: [
            { reference: { contains: p.q, mode: "insensitive" } },
            { customer: { name: { contains: p.q, mode: "insensitive" } } },
            { supplier: { name: { contains: p.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  const [rows, total, sums, currency] = await Promise.all([
    prisma.payment.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        customer: { select: { name: true } },
        supplier: { select: { name: true } },
        sale: { select: { invoiceNo: true } },
        createdBy: { select: { name: true } },
      },
    }),
    prisma.payment.count({ where }),
    prisma.payment.groupBy({ by: ["type"], where: { ...where, status: "APPROVED" }, _sum: { amount: true } }),
    getCurrency(),
  ]);
  const received = sums.find((s) => s.type === "CUSTOMER_IN")?._sum.amount ?? 0;
  const paid = sums.find((s) => s.type === "SUPPLIER_OUT")?._sum.amount ?? 0;

  return (
    <div>
      <PageHeader
        title="Payments"
        description="Due collected from customers and payments made to suppliers (after the original invoice or purchase)."
        actions={
          hasPermission(session.user.role, "entries:create") ? (
            <LinkButton href="/payments/new">
              <Plus className="h-4 w-4" /> New payment
            </LinkButton>
          ) : undefined
        }
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <Stat label="Received from customers (approved, filtered)" value={formatCurrency(received, currency)} tone="green" />
        <Stat label="Paid to suppliers (approved, filtered)" value={formatCurrency(paid, currency)} />
      </div>
      <FilterBar
        action="/payments"
        values={p.raw}
        search="Customer, supplier or reference"
        selects={[
          {
            name: "type",
            label: "Type",
            options: [
              { value: "CUSTOMER_IN", label: "From customer" },
              { value: "SUPPLIER_OUT", label: "To supplier" },
            ],
          },
        ]}
      />
      <Table
        head={
          <tr>
            <th className={th}>Date</th>
            <th className={th}>Type</th>
            <th className={th}>Party</th>
            <th className={th}>Invoice</th>
            <th className={th}>Method</th>
            <th className={`${th} text-right`}>Amount</th>
            <th className={th}>Entered by</th>
            <th className={th}>Status</th>
          </tr>
        }
        empty="No payments match these filters."
      >
        {rows.map((r) => (
          <tr key={r.id} className="hover:bg-slate-50">
            <td className={td}>
              <Link href={`/payments/${r.id}`} className="font-medium text-indigo-700 hover:underline">
                {formatDate(r.entryDate)}
              </Link>
            </td>
            <td className={td}>{r.type === "CUSTOMER_IN" ? "From customer" : "To supplier"}</td>
            <td className={td}>{r.customer?.name ?? r.supplier?.name ?? "—"}</td>
            <td className={td}>{r.sale?.invoiceNo ?? "—"}</td>
            <td className={td}>{PAYMENT_METHOD_LABEL[r.method]}</td>
            <td className={tdNum}>{formatCurrency(r.amount, currency)}</td>
            <td className={td}>{r.createdBy.name}</td>
            <td className={td}>
              <StatusBadge status={r.status} />
            </td>
          </tr>
        ))}
      </Table>
      <Pager page={p.page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => pageHref("/payments", p.raw, n)} />
    </div>
  );
}
