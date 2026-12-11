import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Eye, FileDown, FileSpreadsheet, Plus, Wallet } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate } from "@/lib/format";
import { ZERO } from "@/lib/money";
import { visibleEntriesWhere, visiblePaymentsWhere } from "@/lib/entries/access";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { PAGE_SIZE, entryDateWhere, pageHref, readListParams } from "@/lib/entries/list-query";
import { PageHeader } from "@/components/page-header";
import { FilterBar, LinkButton, Pager, StatusBadge, Table, td, tdNum, th } from "@/components/entries/ui";
import { StatTile, StatusTabs } from "@/components/entries/list-kit";

type Dir = "CUSTOMER_IN" | "SUPPLIER_OUT";

export default async function PaymentsListPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const canViewCost = hasPermission(session.user.role, "catalog:view_cost");
  const canCreate = hasPermission(session.user.role, "entries:create");
  const p = readListParams(await searchParams);
  const type: Dir | undefined = p.raw.type === "CUSTOMER_IN" || p.raw.type === "SUPPLIER_OUT" ? p.raw.type : undefined;

  const base: Prisma.PaymentWhereInput = {
    AND: [visibleEntriesWhere(viewer), visiblePaymentsWhere(viewer)],
    ...(type ? { type } : {}),
    ...(await entryDateWhere(p)),
    ...(p.q
      ? {
          OR: [
            { reference: { contains: p.q, mode: "insensitive" } },
            { customer: { name: { contains: p.q, mode: "insensitive" } } },
            { supplier: { name: { contains: p.q, mode: "insensitive" } } },
            { sale: { invoiceNo: { contains: p.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  const where: Prisma.PaymentWhereInput = { ...base, ...(p.status ? { status: p.status } : {}) };

  const [rows, total, sums, counts, suppliers, currency] = await Promise.all([
    prisma.payment.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (p.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        customer: { select: { id: true, name: true } },
        supplier: { select: { id: true, name: true } },
        sale: { select: { id: true, invoiceNo: true } },
        createdBy: { select: { name: true } },
      },
    }),
    prisma.payment.count({ where }),
    prisma.payment.groupBy({ by: ["type"], where: { ...base, status: "APPROVED" }, _sum: { amount: true }, _count: true }),
    prisma.payment.groupBy({ by: ["status"], where: base, _count: true }),
    prisma.supplier.count({ where: { deletedAt: null } }),
    getCurrency(),
  ]);

  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);
  const inSum = sums.find((s) => s.type === "CUSTOMER_IN");
  const outSum = sums.find((s) => s.type === "SUPPLIER_OUT");
  const received = inSum?._sum.amount ?? ZERO;
  const paid = outSum?._sum.amount ?? ZERO;
  const pending = counts.find((c) => c.status === "PENDING")?._count ?? 0;
  const outLabel = suppliers <= 1 ? "Paid to company" : "Paid to suppliers";
  const filtered = Boolean(p.q || type || p.status || p.raw.from || p.raw.to);
  const nothingYet = !filtered && counts.length === 0;
  const exportQs = new URLSearchParams(
    Object.entries(p.raw).filter((e): e is [string, string] => Boolean(e[1]) && ["status", "q", "type", "from", "to"].includes(e[0]))
  ).toString();
  const exportBtn = "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50";

  const dirHref = (d?: Dir) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(p.raw)) if (v && k !== "type" && k !== "page") q.set(k, v);
    if (d) q.set("type", d);
    const qs = q.toString();
    return `/payments${qs ? `?${qs}` : ""}`;
  };
  const DIRS: Array<{ label: string; d?: Dir; icon?: React.ReactNode }> = [
    { label: "All" },
    { label: "Money in", d: "CUSTOMER_IN", icon: <ArrowDownLeft className="h-4 w-4" /> },
    { label: "Money out", d: "SUPPLIER_OUT", icon: <ArrowUpRight className="h-4 w-4" /> },
  ];

  return (
    <div>
      <PageHeader
        title="Payments"
        description="Dues collected from customers and payments (or advances) to the company."
        actions={
          canCreate || !nothingYet ? (
            <div className="flex flex-wrap gap-2">
              {!nothingYet && (
                <>
                  <a href={`/api/payments/export?${exportQs ? `${exportQs}&` : ""}format=pdf`} className={exportBtn}>
                    <FileDown className="h-4 w-4" /> PDF
                  </a>
                  <a href={`/api/payments/export${exportQs ? `?${exportQs}` : ""}`} className={exportBtn}>
                    <FileSpreadsheet className="h-4 w-4" /> Excel
                  </a>
                </>
              )}
              {canCreate && (
                <>
                  <Link href="/payments/new?type=SUPPLIER_OUT" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
                    <ArrowUpRight className="h-4 w-4" /> {suppliers <= 1 ? "Pay company" : "Pay supplier"}
                  </Link>
                  <LinkButton href="/payments/new?type=CUSTOMER_IN">
                    <Plus className="h-4 w-4" /> Receive payment
                  </LinkButton>
                </>
              )}
            </div>
          ) : undefined
        }
      />

      {nothingYet ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
            <Wallet className="h-6 w-6" />
          </span>
          <h2 className="mt-3 text-base font-semibold text-slate-900">No payments yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">Record money a customer pays later, or a payment or advance you give the company.</p>
        </div>
      ) : (
        <>
          <div className={`mb-5 grid gap-4 sm:grid-cols-2 ${canViewCost ? "xl:grid-cols-4" : ""}`}>
            <StatTile label="Received from customers" value={money(received)} hint={`${inSum?._count ?? 0} approved payment${inSum?._count === 1 ? "" : "s"}`} tone="green" />
            {canViewCost && (
              <StatTile label={outLabel} value={money(paid)} hint={`${outSum?._count ?? 0} approved payment${outSum?._count === 1 ? "" : "s"}`} />
            )}
            {canViewCost && <StatTile label="Net cash flow" value={money(received.minus(paid))} hint="Received minus paid out" tone={received.minus(paid).lt(0) ? "amber" : "green"} />}
            <StatTile label="Waiting for approval" value={String(pending)} hint="Not yet in balances" tone={pending ? "amber" : undefined} />
          </div>

          <div className="mb-3 flex flex-wrap gap-2">
            {DIRS.map((x) => {
              const active = type === x.d;
              return (
                <Link
                  key={x.label}
                  href={dirHref(x.d)}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium ${active ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"}`}
                >
                  {x.icon}
                  {x.label}
                </Link>
              );
            })}
          </div>

          <StatusTabs path="/payments" raw={p.raw} current={p.status} counts={counts} />

          <FilterBar action="/payments" values={p.raw} statuses={false} search="Customer, invoice no. or reference" />

          <Table
            head={
              <tr>
                <th className={th}>Date</th>
                <th className={th}>From / to</th>
                <th className={th}>For</th>
                <th className={th}>Method</th>
                <th className={`${th} text-right`}>Amount</th>
                <th className={th}>Status</th>
                <th className={th}>Entered by</th>
                <th className={`${th} w-14`}>
                  <span className="sr-only">View</span>
                </th>
              </tr>
            }
            empty={filtered ? "No payments match these filters." : "No payments yet."}
          >
            {rows.map((r) => {
              const isIn = r.type === "CUSTOMER_IN";
              const live = r.status === "APPROVED" || r.status === "PENDING";
              const partyHref = r.customer ? `/customers/${r.customer.id}` : suppliers <= 1 ? "/company" : r.supplier ? `/suppliers/${r.supplier.id}` : null;
              return (
                <tr key={r.id} className={`hover:bg-slate-50 ${live ? "" : "bg-slate-50/40 text-slate-400"}`}>
                  <td className={`${td} whitespace-nowrap ${live ? "text-slate-600" : ""}`}>{formatDate(r.entryDate)}</td>
                  <td className={td}>
                    <div className="flex items-start gap-2.5">
                      <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${isIn ? "bg-emerald-100 text-emerald-700" : "bg-indigo-100 text-indigo-700"}`}>
                        {isIn ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}
                      </span>
                      <span>
                        {partyHref ? (
                          <Link href={partyHref} className={`font-medium hover:underline ${live ? "text-slate-800" : ""}`}>
                            {r.customer?.name ?? r.supplier?.name ?? "—"}
                          </Link>
                        ) : (
                          <span className="font-medium">{r.customer?.name ?? r.supplier?.name ?? "—"}</span>
                        )}
                        <span className="block text-xs text-slate-400">{isIn ? "Received from customer" : suppliers <= 1 ? "Paid to company" : "Paid to supplier"}</span>
                      </span>
                    </div>
                  </td>
                  <td className={td}>
                    {r.sale ? (
                      <Link href={`/sales/${r.sale.id}`} className="font-mono text-sm text-indigo-700 hover:underline">
                        {r.sale.invoiceNo ?? "Invoice"}
                      </Link>
                    ) : (
                      <span className="text-slate-500">{isIn ? "General" : "Account"}</span>
                    )}
                    {r.note && <span className="block max-w-[220px] truncate text-xs text-slate-400" title={r.note}>{r.note}</span>}
                  </td>
                  <td className={td}>
                    <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{PAYMENT_METHOD_LABEL[r.method]}</span>
                    {r.reference && <span className="block text-xs text-slate-400">Ref {r.reference}</span>}
                  </td>
                  <td className={`${tdNum} font-semibold ${live ? (isIn ? "text-emerald-700" : "text-slate-900") : ""}`}>
                    {isIn ? "+" : "−"} {money(r.amount)}
                    {r.discount.gt(0) && <span className="block text-xs font-medium text-amber-700">+ {money(r.discount)} discount</span>}
                  </td>
                  <td className={td}>
                    <StatusBadge status={r.status} />
                  </td>
                  <td className={`${td} text-slate-500`}>{r.createdBy.name}</td>
                  <td className={`${td} py-2 text-right`}>
                    <Link
                      href={`/payments/${r.id}`}
                      title="View"
                      aria-label="View payment"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
                    >
                      <Eye className="h-4 w-4" />
                    </Link>
                  </td>
                </tr>
              );
            })}
          </Table>
          <Pager page={p.page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => pageHref("/payments", p.raw, n)} />
        </>
      )}
    </div>
  );
}
