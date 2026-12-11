"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Building2 } from "lucide-react";
import { saveEntryAction } from "@/app/(dashboard)/entries/actions";
import { Field, SearchSelect, inputCls, money, type Option } from "@/components/entries/form-kit";
import { MethodPicker, PAY_METHODS, QuickButton, Step, SummaryActions, SummaryRow as Row } from "@/components/entries/form-steps";
import { DatePicker } from "@/components/ui/date-picker";

export interface PaymentFormValues {
  date: string;
  type: "CUSTOMER_IN" | "SUPPLIER_OUT";
  partyId: string;
  saleId: string;
  amount: string;
  /** Settlement discount (Admin only). */
  discount: string;
  discountReason: string;
  method: "CASH" | "BANK" | "MOBILE";
  reference: string;
  note: string;
}

export function PaymentForm({
  initial,
  customers,
  suppliers,
  invoices,
  balances,
  currency,
  editId,
  isAdmin,
  canDiscount,
}: {
  initial: PaymentFormValues;
  /** hint carries the current due where the viewer may see it. */
  customers: Option[];
  suppliers: Option[];
  /** Approved invoices per customer id (only those with a due). */
  invoices: Record<string, Array<{ id: string; label: string; due: number }>>;
  /** Current balance per party id: customer due, or what is owed to the company (negative = advance). */
  balances: Record<string, number>;
  currency: string;
  editId?: string;
  isAdmin: boolean;
  /** Only the Admin may forgive part of a due. */
  canDiscount: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<PaymentFormValues>) => setV((cur) => ({ ...cur, ...patch }));

  const isCustomer = v.type === "CUSTOMER_IN";
  const single = suppliers.length === 1;
  const who = isCustomer ? "customer" : single ? "company" : "supplier";
  const partyInvoices = isCustomer ? (invoices[v.partyId] ?? []) : [];
  const invoice = partyInvoices.find((i) => i.id === v.saleId);
  const party = (isCustomer ? customers : suppliers).find((o) => o.value === v.partyId);
  const known = v.partyId in balances;
  const before = balances[v.partyId] ?? 0;
  const amount = Number(v.amount) || 0;
  const discount = isCustomer && canDiscount ? Number(v.discount) || 0 : 0;
  const settled = amount + discount;
  const after = Math.round((before - settled) * 100) / 100;

  // Customers cannot settle more than they owe (or than the invoice's due); the company can get an advance.
  const limit = isCustomer && known ? (invoice ? invoice.due : Math.max(before, 0)) : null;
  const tooMuch = limit !== null && settled > limit + 0.001;
  const needsReason = discount > 0 && v.discountReason.trim().length < 3;
  const ready = Boolean(v.partyId) && (amount > 0 || discount > 0) && !tooMuch && !needsReason;
  // What is still owed after the cash part, i.e. the most that can be forgiven.
  const remaining = limit !== null ? Math.max(Math.round((limit - amount) * 100) / 100, 0) : 0;
  // Offer to forgive what is left, unless the discount already is exactly that.
  const showRest = remaining > 0 && Math.abs(remaining - discount) > 0.001;

  /**
   * A discount is part of settling the due: when amount + discount would be more than is owed, the
   * cash to collect comes down by the discount (due 136,500, discount 500: collect 136,000).
   */
  function changeDiscount(text: string) {
    const d = Number(text) || 0;
    if (limit !== null && d > 0 && amount + d > limit + 0.001) {
      set({ discount: text, amount: Math.max(Math.round((limit - d) * 100) / 100, 0).toFixed(2) });
    } else {
      set({ discount: text });
    }
  }
  // Quick "pay the due" buttons leave room for a discount already typed.
  const lessDiscount = (n: number) => Math.max(Math.round((n - discount) * 100) / 100, 0).toFixed(2);

  function chooseType(type: PaymentFormValues["type"]) {
    set({ type, partyId: type === "SUPPLIER_OUT" && single ? suppliers[0]!.value : "", saleId: "", amount: "", discount: "", discountReason: "" });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await saveEntryAction("PAYMENT", { ...v, saleId: isCustomer ? v.saleId : "", discount: discount > 0 ? v.discount : "", discountReason: discount > 0 ? v.discountReason : "" }, editId);
      if (!res.ok || !res.id) {
        setError(res.error ?? "Could not save.");
        return;
      }
      router.push(`/payments/${res.id}`);
      router.refresh();
    } catch {
      setError("Request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const balanceLabel = (n: number) =>
    isCustomer ? (n > 0 ? "Owes you" : n < 0 ? "Overpaid by" : "Nothing due") : n > 0 ? `You owe the ${who}` : n < 0 ? `Advance with ${who}` : "Nothing owed";

  return (
    <form onSubmit={submit} className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-5">
        <Step n={1} title="Who is it with?" done={Boolean(v.partyId)}>
          <div className="grid gap-3 sm:grid-cols-2">
            <TypeCard
              active={isCustomer}
              onClick={() => chooseType("CUSTOMER_IN")}
              icon={<ArrowDownLeft className="h-5 w-5" />}
              title="Money received"
              text="A customer pays their due"
              tone="green"
            />
            <TypeCard
              active={!isCustomer}
              onClick={() => chooseType("SUPPLIER_OUT")}
              icon={<ArrowUpRight className="h-5 w-5" />}
              title={single ? "Pay the company" : "Pay a supplier"}
              text={single ? "Payment or advance to the company" : "Payment or advance to a supplier"}
              tone="indigo"
            />
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {!isCustomer && single ? (
              <Field label="Company" className="sm:col-span-2">
                <p className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800">
                  <Building2 className="h-4 w-4 text-indigo-600" /> {suppliers[0]!.label}
                </p>
              </Field>
            ) : (
              <Field label={isCustomer ? "Customer *" : "Supplier *"} className="sm:col-span-2">
                <SearchSelect
                  options={isCustomer ? customers : suppliers}
                  value={v.partyId}
                  onChange={(partyId) => set({ partyId, saleId: "" })}
                  placeholder={isCustomer ? "Search by name or phone" : "Search suppliers"}
                />
              </Field>
            )}
            <Field label="Date *">
              <DatePicker required value={v.date} onChange={(date) => set({ date })} className={inputCls} />
            </Field>
          </div>
          {isCustomer && v.partyId && (
            <Field label="Against invoice" hint="Optional. The payment reduces the customer's total due either way." className="mt-4">
              <select value={v.saleId} onChange={(e) => set({ saleId: e.target.value })} className={inputCls}>
                <option value="">General payment (oldest dues)</option>
                {partyInvoices.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </Step>

        <Step n={2} title="Amount & method" done={(amount > 0 || discount > 0) && !tooMuch}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`Amount (${currency}) *`}>
              <input required inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="0.00" className={`${inputCls} text-lg font-semibold`} />
            </Field>
            <Field label={isCustomer ? "Received by" : "Paid by"}>
              <MethodPicker value={v.method} onChange={(method) => set({ method })} />
            </Field>
          </div>
          {known && (
            <div className="mt-3 flex flex-wrap gap-2">
              {invoice && invoice.due > 0 && <QuickButton onClick={() => set({ amount: lessDiscount(invoice.due) })}>Invoice due {money(invoice.due)}</QuickButton>}
              {before > 0 && <QuickButton onClick={() => set({ amount: isCustomer ? lessDiscount(before) : before.toFixed(2) })}>{isCustomer ? "Full due" : "Pay all owed"} {money(before)}</QuickButton>}
              {before > 0 && <QuickButton onClick={() => set({ amount: (before / 2).toFixed(2) })}>Half</QuickButton>}
            </div>
          )}
          {isCustomer && canDiscount && v.partyId && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/50 p-4">
              <p className="text-sm font-semibold text-amber-900">Discount (optional)</p>
              <p className="mt-0.5 text-xs text-amber-800/80">
                Forgive part of the due when the customer pays. It clears the due but is not cash received, and it lowers profit.
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field label={`Discount (${currency})`}>
                  <input inputMode="decimal" value={v.discount} onChange={(e) => changeDiscount(e.target.value)} placeholder="0.00" className={inputCls} />
                </Field>
                <Field label={discount > 0 ? "Reason *" : "Reason"}>
                  <input value={v.discountReason} onChange={(e) => set({ discountReason: e.target.value })} maxLength={200} placeholder="e.g. Settled early, rounding" className={inputCls} />
                </Field>
              </div>
              {(showRest || discount > 0) && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {showRest && <QuickButton onClick={() => set({ discount: remaining.toFixed(2) })}>Discount the rest {money(remaining)}</QuickButton>}
                  {discount > 0 && <QuickButton onClick={() => set({ discount: "", discountReason: "" })}>No discount</QuickButton>}
                </div>
              )}
              {discount > 0 && (
                <p className="mt-3 rounded-lg bg-white px-3 py-2 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
                  Collect <strong>{money(amount)}</strong> + discount <strong>{money(discount)}</strong> = <strong>{money(settled)}</strong> cleared from the due.
                </p>
              )}
            </div>
          )}
          <Field label="Reference" hint={v.method === "CASH" ? "Receipt no., if any" : v.method === "BANK" ? "Cheque or bank transaction no." : "bKash / Nagad transaction ID"} className="mt-4">
            <input value={v.reference} onChange={(e) => set({ reference: e.target.value })} className={inputCls} />
          </Field>
          <Field label="Note" className="mt-4">
            <textarea rows={2} value={v.note} onChange={(e) => set({ note: e.target.value })} placeholder={isCustomer ? "Optional" : "Optional: e.g. advance for next delivery"} className={inputCls} />
          </Field>
        </Step>
      </div>

      <aside className="lg:sticky lg:top-20 lg:self-start">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className={`border-b px-5 py-4 ${isCustomer ? "border-emerald-100 bg-emerald-50/60" : "border-indigo-100 bg-indigo-50/60"}`}>
            <p className={`flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide ${isCustomer ? "text-emerald-700" : "text-indigo-700"}`}>
              {isCustomer ? <ArrowDownLeft className="h-3.5 w-3.5" /> : <ArrowUpRight className="h-3.5 w-3.5" />}
              {isCustomer ? "Money in" : "Money out"}
            </p>
            <p className="mt-1 truncate text-base font-semibold text-slate-900">{party ? party.label : `No ${who} chosen`}</p>
            {invoice && <p className="mt-0.5 text-xs text-slate-500">Against {invoice.label.split(" · ")[0]}</p>}
          </div>
          <dl className="space-y-2 px-5 py-4 text-sm">
            {known && (
              <Row label={`Now: ${balanceLabel(before).toLowerCase()}`}>
                <span className={before > 0 ? "text-amber-700" : before < 0 ? "text-emerald-700" : ""}>{money(Math.abs(before))}</span>
              </Row>
            )}
            <div className="flex items-baseline justify-between border-t border-slate-100 pt-3">
              <dt className="font-semibold text-slate-900">This payment</dt>
              <dd className="text-xl font-bold tabular-nums text-slate-900">
                <span className="mr-1 text-xs font-medium text-slate-400">{currency}</span>
                {money(amount)}
              </dd>
            </div>
            {discount > 0 && (
              <Row label="Discount given">
                <span className="text-amber-700">− {money(discount)}</span>
              </Row>
            )}
            {discount > 0 && <Row label="Cleared from due">{money(settled)}</Row>}
            <Row label="Method">{PAY_METHODS.find((m) => m.value === v.method)?.label}</Row>
            {known && v.partyId && (
              <div className={`flex items-baseline justify-between rounded-lg px-3 py-2 ${after > 0 ? "bg-amber-50" : "bg-emerald-50"}`}>
                <dt className={`font-semibold ${after > 0 ? "text-amber-800" : "text-emerald-800"}`}>After: {balanceLabel(after).toLowerCase()}</dt>
                <dd className={`font-bold tabular-nums ${after > 0 ? "text-amber-800" : "text-emerald-800"}`}>{money(Math.abs(after))}</dd>
              </div>
            )}
          </dl>

          {tooMuch && (
            <p className="mx-5 mb-3 flex items-start gap-1.5 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {invoice ? `Only ${money(invoice.due)} is due on this invoice (payment plus discount).` : `This customer owes only ${money(Math.max(before, 0))}.`}
            </p>
          )}
          {!isCustomer && known && after < 0 && amount > 0 && (
            <p className="mx-5 mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {money(Math.min(amount, -after))} is kept as an advance and used for the next deliveries.
            </p>
          )}
          {error && <p className="mx-5 mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

          <SummaryActions
            busy={busy}
            ready={ready}
            label={editId ? "Resubmit for approval" : isAdmin ? "Save and approve" : "Submit for approval"}
            help={
              !ready
                ? !v.partyId
                  ? `Choose the ${who} to continue.`
                  : amount <= 0 && discount <= 0
                    ? "Enter the amount."
                    : needsReason
                      ? "Give a reason for the discount."
                      : "The amount plus discount is more than is due."
                : isAdmin
                  ? "Approved immediately: balances update now."
                  : "Balances change only after the Admin approves."
            }
          />
        </div>
      </aside>
    </form>
  );
}

function TypeCard({ active, onClick, icon, title, text, tone }: { active: boolean; onClick: () => void; icon: React.ReactNode; title: string; text: string; tone: "green" | "indigo" }) {
  const on = tone === "green" ? "border-emerald-400 bg-emerald-50 ring-2 ring-emerald-100" : "border-indigo-400 bg-indigo-50 ring-2 ring-indigo-100";
  const iconOn = tone === "green" ? "bg-emerald-600 text-white" : "bg-indigo-600 text-white";
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${active ? on : "border-slate-200 bg-white hover:border-slate-300"}`}>
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${active ? iconOn : "bg-slate-100 text-slate-500"}`}>{icon}</span>
      <span>
        <span className="block text-sm font-semibold text-slate-900">{title}</span>
        <span className="block text-xs text-slate-500">{text}</span>
      </span>
    </button>
  );
}
