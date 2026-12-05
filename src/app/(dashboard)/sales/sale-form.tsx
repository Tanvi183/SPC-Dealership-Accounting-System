"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Circle, Loader2, UserPlus, X } from "lucide-react";
import { createPartyAction, saveEntryAction } from "@/app/(dashboard)/entries/actions";
import {
  Field,
  LineEditor,
  SearchSelect,
  inputCls,
  leaveForm,
  lineAmount,
  money,
  newLine,
  previewPieces,
  serializeLines,
  type LineState,
  type Option,
} from "@/components/entries/form-kit";

export interface SaleFormValues {
  date: string;
  customerId: string;
  paidAmount: string;
  paymentMethod: "CASH" | "BANK" | "MOBILE";
  note: string;
  lines: LineState[];
}

const METHODS: Array<{ value: SaleFormValues["paymentMethod"]; label: string }> = [
  { value: "CASH", label: "Cash" },
  { value: "BANK", label: "Bank" },
  { value: "MOBILE", label: "Mobile" },
];

export function SaleForm({
  initial,
  customers: initialCustomers,
  customerDues = {},
  currency,
  editId,
  isAdmin,
}: {
  initial: SaleFormValues;
  customers: Option[];
  /** What each customer already owes (before this sale), for the summary. */
  customerDues?: Record<string, number>;
  currency: string;
  editId?: string;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState<SaleFormValues>(initial.lines.length ? initial : { ...initial, lines: [newLine()] });
  const [customers, setCustomers] = useState(initialCustomers);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addingBusy, setAddingBusy] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ name: "", phone: "", address: "" });
  const set = (patch: Partial<SaleFormValues>) => setV((cur) => ({ ...cur, ...patch }));

  const filled = v.lines.filter((l) => l.variant);
  const total = useMemo(() => v.lines.reduce((a, l) => a + (lineAmount(l) ?? 0), 0), [v.lines]);
  const discounts = useMemo(() => v.lines.reduce((a, l) => a + (l.variant ? Number(l.discount) || 0 : 0), 0), [v.lines]);
  const pieces = useMemo(() => v.lines.reduce((a, l) => a + (l.variant ? (previewPieces(l.quantity).pieces ?? 0) : 0), 0), [v.lines]);
  const paid = Number(v.paidAmount) || 0;
  const due = Math.round((total - paid) * 100) / 100;
  const customer = customers.find((c) => c.value === v.customerId);
  const previousDue = v.customerId ? (customerDues[v.customerId] ?? 0) : 0;
  const linesReady = filled.length > 0 && filled.every((l) => previewPieces(l.quantity).pieces && Number(l.unitPrice) > 0);
  const ready = Boolean(v.customerId) && linesReady && paid <= total + 0.001;

  async function addCustomer() {
    if (newCustomer.name.trim().length < 2) {
      setError("Enter the new customer's name.");
      return;
    }
    setError(null);
    setAddingBusy(true);
    try {
      const res = await createPartyAction("customer", newCustomer);
      if (!res.ok || !res.id) {
        setError(res.error ?? "Could not add the customer.");
        return;
      }
      setCustomers((cur) => [{ value: res.id!, label: res.name ?? newCustomer.name, hint: newCustomer.phone || undefined }, ...cur]);
      set({ customerId: res.id });
      setAdding(false);
      setNewCustomer({ name: "", phone: "", address: "" });
    } finally {
      setAddingBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await saveEntryAction(
        "SALE",
        {
          date: v.date,
          customerId: v.customerId,
          paidAmount: v.paidAmount,
          paymentMethod: v.paymentMethod,
          note: v.note,
          lines: serializeLines("sale", v.lines),
        },
        editId
      );
      if (!res.ok || !res.id) {
        setError(res.error ?? "Could not save.");
        return;
      }
      router.push(`/sales/${res.id}`);
      router.refresh();
    } catch {
      setError("Request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      {/* ---------------- Steps ---------------- */}
      <div className="min-w-0 space-y-5">
        <Step n={1} title="Customer" done={Boolean(v.customerId)}>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Customer *" className="sm:col-span-2">
              <SearchSelect options={customers} value={v.customerId} onChange={(customerId) => set({ customerId })} placeholder="Search by name or phone" />
            </Field>
            <Field label="Date *">
              <input type="date" required value={v.date} onChange={(e) => set({ date: e.target.value })} className={inputCls} />
            </Field>
          </div>
          {!adding ? (
            <button type="button" onClick={() => setAdding(true)} className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700 hover:underline">
              <UserPlus className="h-4 w-4" /> New customer
            </button>
          ) : (
            <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/50 p-4">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-sm font-semibold text-slate-800">New customer</p>
                <button type="button" onClick={() => setAdding(false)} className="rounded-md p-1 text-slate-500 hover:bg-white" aria-label="Close new customer">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Name *">
                  <input autoFocus value={newCustomer.name} onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })} className={inputCls} />
                </Field>
                <Field label="Phone">
                  <input value={newCustomer.phone} onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })} inputMode="tel" placeholder="01XXXXXXXXX" className={inputCls} />
                </Field>
                <Field label="Address">
                  <input value={newCustomer.address} onChange={(e) => setNewCustomer({ ...newCustomer, address: e.target.value })} className={inputCls} />
                </Field>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={addingBusy}
                  onClick={addCustomer}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-60"
                >
                  {addingBusy && <Loader2 className="h-4 w-4 animate-spin" />} Add and select
                </button>
                {!isAdmin && <span className="text-xs text-slate-500">The Admin approves new customers before the sale is approved.</span>}
              </div>
            </div>
          )}
        </Step>

        <Step n={2} title="Products" done={linesReady} hint="Search a product, enter pieces. Price comes from the catalog; change it only if agreed.">
          <LineEditor mode="sale" lines={v.lines} onChange={(lines) => set({ lines })} currency={currency} />
        </Step>

        <Step n={3} title="Payment" done={Boolean(v.customerId) && linesReady}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`Received now (${currency})`} hint="Full, part or nothing. The rest is added to the customer's due.">
              <input inputMode="decimal" value={v.paidAmount} onChange={(e) => set({ paidAmount: e.target.value })} placeholder="0.00" className={`${inputCls} text-lg font-semibold`} />
            </Field>
            <Field label="Received by">
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
                {METHODS.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    onClick={() => set({ paymentMethod: m.value })}
                    className={`rounded-md py-2 text-sm font-medium ${v.paymentMethod === m.value ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200" : "text-slate-500 hover:text-slate-800"}`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <QuickButton onClick={() => set({ paidAmount: total > 0 ? total.toFixed(2) : "" })}>Paid in full</QuickButton>
            <QuickButton onClick={() => set({ paidAmount: total > 0 ? (total / 2).toFixed(2) : "" })}>Half</QuickButton>
            <QuickButton onClick={() => set({ paidAmount: "" })}>Nothing now</QuickButton>
          </div>
          <Field label="Note" className="mt-4">
            <textarea rows={2} value={v.note} onChange={(e) => set({ note: e.target.value })} placeholder="Optional: delivery, promise to pay, anything useful" className={inputCls} />
          </Field>
        </Step>
      </div>

      {/* ---------------- Summary ---------------- */}
      <aside className="lg:sticky lg:top-20 lg:self-start">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-5 py-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Order summary</p>
            <p className="mt-1 truncate text-base font-semibold text-slate-900">{customer ? customer.label : "No customer chosen"}</p>
            {customer && previousDue > 0 && (
              <p className="mt-0.5 text-xs text-amber-700">
                Already owes {currency} {money(previousDue)}
              </p>
            )}
          </div>
          <dl className="space-y-2 px-5 py-4 text-sm">
            <Row label="Products">{filled.length}</Row>
            <Row label="Pieces">{pieces.toLocaleString("en-US")}</Row>
            {discounts > 0 && <Row label="Discounts">− {money(discounts)}</Row>}
            <div className="flex items-baseline justify-between border-t border-slate-100 pt-3">
              <dt className="font-semibold text-slate-900">Invoice total</dt>
              <dd className="text-xl font-bold tabular-nums text-slate-900">
                <span className="mr-1 text-xs font-medium text-slate-400">{currency}</span>
                {money(total)}
              </dd>
            </div>
            <Row label={`Received (${METHODS.find((m) => m.value === v.paymentMethod)?.label})`}>
              <span className="text-emerald-700">{money(paid)}</span>
            </Row>
            <div className={`flex items-baseline justify-between rounded-lg px-3 py-2 ${due > 0 ? "bg-amber-50" : "bg-emerald-50"}`}>
              <dt className={`font-semibold ${due > 0 ? "text-amber-800" : "text-emerald-800"}`}>{due > 0 ? "Due on this sale" : "Fully paid"}</dt>
              <dd className={`font-bold tabular-nums ${due > 0 ? "text-amber-800" : "text-emerald-800"}`}>{money(Math.max(due, 0))}</dd>
            </div>
            {customer && previousDue + Math.max(due, 0) > 0 && (
              <Row label="Customer's total due after">
                <span className="font-semibold">{money(previousDue + Math.max(due, 0))}</span>
              </Row>
            )}
          </dl>

          {paid > total + 0.001 && (
            <p className="mx-5 mb-3 flex items-start gap-1.5 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Received is more than the invoice total.
            </p>
          )}
          {error && <p className="mx-5 mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

          <div className="space-y-2 border-t border-slate-100 bg-slate-50/60 px-5 py-4">
            <button
              type="submit"
              disabled={busy || !ready}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {busy ? "Saving..." : editId ? "Resubmit for approval" : isAdmin ? "Save and approve" : "Submit for approval"}
            </button>
            <button type="button" onClick={leaveForm} disabled={busy} className="w-full rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
              Cancel
            </button>
            <p className="pt-1 text-center text-xs text-slate-500">
              {!ready
                ? !v.customerId
                  ? "Choose a customer to continue."
                  : !linesReady
                    ? "Add at least one product with pieces and a price."
                    : "Received can't be more than the total."
                : isAdmin
                  ? "Approved immediately: invoice number and stock now."
                  : "Stock and dues change only after the Admin approves."}
            </p>
          </div>
        </div>
      </aside>
    </form>
  );
}

function Step({ n, title, done, hint, children }: { n: number; title: string; done: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
      <div className="mb-4 flex items-start gap-3">
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold ${done ? "bg-emerald-100 text-emerald-700" : "bg-indigo-100 text-indigo-700"}`}>
          {done ? <CheckCircle2 className="h-4 w-4" /> : n}
        </span>
        <div>
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
        </div>
        {!done && <Circle className="ml-auto mt-1 h-3 w-3 text-slate-300" aria-hidden />}
      </div>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="tabular-nums text-slate-800">{children}</dd>
    </div>
  );
}

function QuickButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700">
      {children}
    </button>
  );
}
