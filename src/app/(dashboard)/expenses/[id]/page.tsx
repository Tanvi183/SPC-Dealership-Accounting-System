import Link from "next/link";
import { notFound } from "next/navigation";
import { Banknote, Building2, CalendarDays, CheckCircle2, CircleDot, ExternalLink, FileText, Paperclip, StickyNote, Tag, UserRound, XCircle } from "lucide-react";
import { requirePagePermission } from "@/lib/auth-guards";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getCurrency } from "@/lib/settings";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { canSeeEntry, visibleEntriesWhere } from "@/lib/entries/access";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { entryDateWhere } from "@/lib/entries/list-query";
import { dateKeyOf } from "@/lib/entries/prefill";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/entries/ui";
import { WorkflowPanel } from "@/components/entries/workflow-panel";
import { EntryChangeBox } from "@/components/entries/entry-change-box";

const card = "overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs";
const cardHead = "border-b border-slate-100 px-5 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500";

export default async function ExpenseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePagePermission("catalog:view");
  const viewer = { id: session.user.id, role: session.user.role };
  const { id } = await params;
  const doc = await prisma.expense.findUnique({
    where: { id },
    include: {
      category: { select: { name: true } },
      stockIn: { select: { id: true, documentNo: true } },
      createdBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      cancelledBy: { select: { name: true } },
    },
  });
  if (!doc || !canSeeEntry(viewer, doc)) notFound();

  // The same category in the expense's month, for context.
  const dayKey = await dateKeyOf(doc.entryDate);
  const monthStart = `${dayKey.slice(0, 8)}01`;
  const monthEnd = (() => {
    const [y, m] = dayKey.split("-").map(Number) as [number, number];
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${dayKey.slice(0, 8)}${String(last).padStart(2, "0")}`;
  })();
  const receiptId = doc.receiptUrl?.startsWith("/api/receipts/") ? doc.receiptUrl.slice("/api/receipts/".length) : null;
  const [currency, monthAgg, recent, receipt] = await Promise.all([
    getCurrency(),
    prisma.expense.aggregate({
      where: { ...visibleEntriesWhere(viewer), categoryId: doc.categoryId, status: "APPROVED", ...(await entryDateWhere({ from: monthStart, to: monthEnd })) },
      _sum: { amount: true },
      _count: true,
    }),
    prisma.expense.findMany({
      where: { ...visibleEntriesWhere(viewer), categoryId: doc.categoryId, id: { not: doc.id }, status: { in: ["APPROVED", "PENDING"] } },
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: 5,
      select: { id: true, entryDate: true, amount: true, payee: true, status: true },
    }),
    receiptId ? prisma.receipt.findUnique({ where: { id: receiptId }, select: { contentType: true, fileName: true, size: true } }) : Promise.resolve(null),
  ]);
  const money = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, currency);
  const live = doc.status === "APPROVED" || doc.status === "PENDING";
  const monthName = new Date(`${monthStart}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const isImage = receipt?.contentType.startsWith("image/") ?? false;

  const activity = [
    { label: "Entered", who: doc.createdBy.name, at: doc.createdAt, icon: CircleDot, tone: "text-slate-400" },
    ...(doc.approvedBy && doc.approvedAt ? [{ label: "Approved", who: doc.approvedBy.name, at: doc.approvedAt, icon: CheckCircle2, tone: "text-emerald-600" }] : []),
    ...(doc.cancelledBy && doc.cancelledAt ? [{ label: "Cancelled", who: doc.cancelledBy.name, at: doc.cancelledAt, icon: XCircle, tone: "text-red-600" }] : []),
  ];

  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader
        back={{ href: "/expenses", label: "Back to Expenses" }}
        title={`${doc.category.name} expense`}
        description={`${formatDate(doc.entryDate)}${doc.payee ? ` · paid to ${doc.payee}` : ""}`}
        actions={<StatusBadge status={doc.status} />}
      />

      {doc.stockIn ? (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
          Delivery cost of{" "}
          <Link href={`/stock-in/${doc.stockIn.id}`} className="font-semibold underline">
            stock in {doc.stockIn.documentNo ?? "(not yet approved)"}
          </Link>
          . It is approved, rejected or cancelled together with that stock in.
        </div>
      ) : (
        <>
          <EntryChangeBox type="EXPENSE" id={doc.id} status={doc.status} createdById={doc.createdById} />
          <WorkflowPanel
            type="EXPENSE"
            id={doc.id}
            status={doc.status}
            canApprove={hasPermission(session.user.role, "entries:approve")}
            canCancel={hasPermission(session.user.role, "entries:edit_approved")}
            editHref={doc.createdById === session.user.id ? `/expenses/new?edit=${doc.id}` : undefined}
            rejectReason={doc.rejectReason}
            cancelReason={doc.cancelReason}
          />
        </>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        {/* ---------------- Expense ---------------- */}
        <div className="min-w-0 space-y-5">
          <section className={card}>
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 p-6">
              <div>
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${live ? "bg-indigo-50 text-indigo-700" : "bg-slate-100 text-slate-500"}`}>
                  <Tag className="h-3.5 w-3.5" /> {doc.category.name}
                </span>
                <p className={`mt-3 text-3xl font-bold tabular-nums ${live ? "text-slate-900" : "text-slate-400 line-through"}`}>{money(doc.amount)}</p>
                <p className="mt-1 text-sm text-slate-500">
                  {doc.status === "APPROVED"
                    ? "Counted in profit and cash."
                    : doc.status === "PENDING"
                      ? "Not counted yet: waiting for the Admin."
                      : doc.status === "CANCELLED"
                        ? "Cancelled: no longer counted."
                        : "Rejected: not counted."}
                </p>
              </div>
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
                <Banknote className="h-7 w-7" />
              </span>
            </div>

            <dl className="grid gap-px bg-slate-100 sm:grid-cols-2">
              <Fact icon={CalendarDays} label="Date">
                {formatDate(doc.entryDate)}
              </Fact>
              <Fact icon={Banknote} label="Paid from">
                {PAYMENT_METHOD_LABEL[doc.method]}
              </Fact>
              <Fact icon={Building2} label="Paid to">
                {doc.payee ?? <span className="text-slate-400">Not recorded</span>}
              </Fact>
              <Fact icon={UserRound} label="Paid by (staff)">
                {doc.paidBy ?? <span className="text-slate-400">Not recorded</span>}
              </Fact>
            </dl>

            {doc.note && (
              <div className="border-t border-slate-100 p-5">
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-700">
                    <StickyNote className="h-3.5 w-3.5" /> Note
                  </span>
                  {doc.note}
                </div>
              </div>
            )}
          </section>

          <section className={card}>
            <p className={`${cardHead} flex items-center gap-1.5`}>
              <Paperclip className="h-3.5 w-3.5" /> Receipt
            </p>
            <div className="p-5">
              {!doc.receiptUrl ? (
                <p className="text-sm text-slate-500">No receipt attached.{doc.status === "REJECTED" && doc.createdById === session.user.id ? " You can add one when you fix and resubmit." : ""}</p>
              ) : isImage ? (
                <a href={doc.receiptUrl} target="_blank" rel="noopener noreferrer" className="group block">
                  {/* eslint-disable-next-line @next/next/no-img-element -- private, auth-checked file; not for the image optimiser */}
                  <img src={doc.receiptUrl} alt="Receipt" className="max-h-[28rem] w-auto rounded-lg border border-slate-200 object-contain" />
                  <span className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-indigo-700 group-hover:underline">
                    Open full size <ExternalLink className="h-3.5 w-3.5" />
                  </span>
                </a>
              ) : (
                <a
                  href={doc.receiptUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 rounded-lg border border-slate-200 px-4 py-3 transition hover:border-indigo-200 hover:bg-indigo-50/40"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600">
                    <FileText className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-slate-800">{receipt?.fileName ?? (receiptId ? "Receipt" : doc.receiptUrl)}</span>
                    <span className="block text-xs text-slate-500">
                      {receipt ? `${receipt.contentType === "application/pdf" ? "PDF" : receipt.contentType} · ${(receipt.size / 1024).toFixed(0)} KB` : "External link"}
                    </span>
                  </span>
                  <ExternalLink className="h-4 w-4 shrink-0 text-slate-400" />
                </a>
              )}
            </div>
          </section>
        </div>

        {/* ---------------- Sidebar ---------------- */}
        <aside className="space-y-5 lg:sticky lg:top-20 lg:self-start">
          <section className={card}>
            <p className={cardHead}>
              {doc.category.name} · {monthName}
            </p>
            <div className="px-5 py-4">
              <p className="text-2xl font-bold tabular-nums text-slate-900">{money(monthAgg._sum.amount ?? 0)}</p>
              <p className="text-xs text-slate-500">
                {monthAgg._count} approved expense{monthAgg._count === 1 ? "" : "s"} this month
                {doc.status !== "APPROVED" ? " (this one not included)" : ""}
              </p>
              {recent.length > 0 && (
                <ol className="mt-4 space-y-1 border-t border-slate-100 pt-3">
                  <li className="pb-1 text-xs font-medium text-slate-500">Earlier in {doc.category.name}</li>
                  {recent.map((r) => (
                    <li key={r.id}>
                      <Link href={`/expenses/${r.id}`} className="-mx-2 flex items-start justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50">
                        <span className="min-w-0">
                          <span className="block truncate text-sm text-slate-700">{r.payee ?? "No payee"}</span>
                          <span className="block text-xs text-slate-400">
                            {formatDate(r.entryDate)}
                            {r.status === "PENDING" ? " · pending" : ""}
                          </span>
                        </span>
                        <span className="shrink-0 text-sm font-medium tabular-nums text-slate-800">{money(r.amount)}</span>
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
              <Link href={`/expenses?categoryId=${doc.categoryId}`} className="mt-3 inline-block text-sm font-medium text-indigo-700 hover:underline">
                All {doc.category.name} expenses →
              </Link>
            </div>
          </section>

          <section className={card}>
            <p className={cardHead}>Activity</p>
            <ol className="space-y-3 px-5 py-4">
              {activity.map((a) => (
                <li key={a.label} className="flex items-start gap-2.5">
                  <a.icon className={`mt-0.5 h-4 w-4 shrink-0 ${a.tone}`} />
                  <span className="text-sm">
                    <span className="font-medium text-slate-800">{a.label}</span> <span className="text-slate-500">by {a.who}</span>
                    <span className="block text-xs text-slate-400">{formatDateTime(a.at)}</span>
                  </span>
                </li>
              ))}
              {doc.status === "PENDING" && (
                <li className="flex items-start gap-2.5">
                  <CircleDot className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                  <span className="text-sm text-slate-500">Waiting for the Admin to approve</span>
                </li>
              )}
            </ol>
          </section>
        </aside>
      </div>
    </div>
  );
}

function Fact({ icon: Icon, label, children }: { icon: React.ComponentType<{ className?: string }>; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 bg-white px-6 py-4">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
      <div className="min-w-0">
        <dt className="text-xs text-slate-500">{label}</dt>
        <dd className="mt-0.5 font-medium text-slate-900">{children}</dd>
      </div>
    </div>
  );
}
