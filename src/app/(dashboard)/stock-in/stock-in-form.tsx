"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Building2 } from "lucide-react";
import { saveEntryAction } from "@/app/(dashboard)/entries/actions";
import {
  Field,
  LineEditor,
  SearchSelect,
  inputCls,
  lineAmount,
  money,
  newLine,
  previewPieces,
  sqftFor,
  sqftLabel,
  serializeLines,
  type LineState,
  type Option,
} from "@/components/entries/form-kit";
import {
  MethodPicker,
  PAY_METHODS,
  QuickButton,
  Step,
  SummaryActions,
  SummaryRow as Row,
} from "@/components/entries/form-steps";

export interface StockInFormValues {
  date: string;
  supplierId: string;
  supplierRef: string;
  transportCost: string;
  paidAmount: string;
  paymentMethod: "CASH" | "BANK" | "MOBILE";
  note: string;
  lines: LineState[];
}

/** What is already owed to each company and its credit limit (only for roles that may see cost). */
export type SupplierAccount = { owed: number; creditLimit: number };

/** The business day before/after a YYYY-MM-DD key. */
function shiftDay(key: string, delta: number): string {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

export function StockInForm({
  initial,
  suppliers,
  accounts,
  currency,
  editId,
  isAdmin,
  today,
}: {
  initial: StockInFormValues;
  suppliers: Option[];
  accounts?: Record<string, SupplierAccount>;
  currency: string;
  editId?: string;
  isAdmin: boolean;
  /** Today's business date (YYYY-MM-DD), for the Today / Yesterday buttons. */
  today: string;
}) {
  const router = useRouter();
  const [v, setV] = useState<StockInFormValues>(
    initial.lines.length ? initial : { ...initial, lines: [newLine()] },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<StockInFormValues>) =>
    setV((cur) => ({ ...cur, ...patch }));

  const single = suppliers.length === 1;
  const who = single ? "company" : "supplier";
  const filled = v.lines.filter((l) => l.variant);
  const goods = useMemo(
    () => v.lines.reduce((a, l) => a + (lineAmount(l) ?? 0), 0),
    [v.lines],
  );
  const pieces = useMemo(
    () =>
      v.lines.reduce(
        (a, l) => a + (l.variant ? (previewPieces(l.quantity).pieces ?? 0) : 0),
        0,
      ),
    [v.lines],
  );
  // Sq ft of the lines priced per sq ft.
  const sqft = useMemo(
    () =>
      v.lines.reduce(
        (a, l) =>
          a +
          (l.variant?.priceBasis === "SQFT"
            ? sqftFor(l.variant, previewPieces(l.quantity).pieces ?? 0)
            : 0),
        0,
      ),
    [v.lines],
  );
  const transport = Number(v.transportCost) || 0;
  const paid = Number(v.paidAmount) || 0;
  const payable = Math.round((goods - paid) * 100) / 100;
  const supplier = suppliers.find((s) => s.value === v.supplierId);
  const account = v.supplierId ? accounts?.[v.supplierId] : undefined;
  const owedAfter = account ? account.owed + Math.max(payable, 0) : null;
  const overLimit =
    account &&
    account.creditLimit > 0 &&
    owedAfter !== null &&
    owedAfter > account.creditLimit;

  const linesReady =
    filled.length > 0 &&
    filled.every(
      (l) => previewPieces(l.quantity).pieces && Number(l.unitPrice) > 0,
    );
  const ready = Boolean(v.supplierId) && linesReady && paid <= goods + 0.001;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await saveEntryAction(
        "STOCK_IN",
        {
          date: v.date,
          supplierId: v.supplierId,
          supplierRef: v.supplierRef,
          transportCost: v.transportCost,
          paidAmount: v.paidAmount,
          paymentMethod: v.paymentMethod,
          note: v.note,
          lines: serializeLines("stock-in", v.lines),
        },
        editId,
      );
      if (!res.ok || !res.id) {
        setError(res.error ?? "Could not save.");
        return;
      }
      router.push(`/stock-in/${res.id}`);
      router.refresh();
    } catch {
      setError("Request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]"
    >
      {/* ---------------- Steps ---------------- */}
      <div className="min-w-0 space-y-5">
        <Step
          n={1}
          title="Delivery details"
          done={Boolean(v.supplierId) && Boolean(v.date)}
        >
          <div className="grid gap-4 sm:grid-cols-3">
            {single ? (
              <Field label="Company" className="sm:col-span-3">
                <p className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800">
                  <Building2 className="h-4 w-4 text-indigo-600" />{" "}
                  {suppliers[0]!.label}
                </p>
              </Field>
            ) : (
              <Field label="Supplier / factory *" className="sm:col-span-3">
                <SearchSelect
                  options={suppliers}
                  value={v.supplierId}
                  onChange={(supplierId) => set({ supplierId })}
                  placeholder="Search suppliers"
                />
              </Field>
            )}
            <Field label="Date *">
              <input
                type="date"
                required
                value={v.date}
                onChange={(e) => set({ date: e.target.value })}
                className={inputCls}
              />
              <div className="mt-1.5 flex gap-1.5">
                {[
                  { label: "Today", key: today },
                  { label: "Yesterday", key: shiftDay(today, -1) },
                ].map((d) => (
                  <button
                    key={d.label}
                    type="button"
                    onClick={() => set({ date: d.key })}
                    aria-pressed={v.date === d.key}
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                      v.date === d.key
                        ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                        : "border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-800"
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </Field>
            <Field
              label={`${single ? "Company" : "Supplier"} invoice / challan no.`}
              className="sm:col-span-2"
            >
              <input
                value={v.supplierRef}
                onChange={(e) => set({ supplierRef: e.target.value })}
                placeholder="As printed on their invoice"
                className={inputCls}
              />
            </Field>
          </div>
        </Step>

        <Step
          n={2}
          title="Products received"
          done={linesReady}
          hint="Enter the sq ft (or pieces) and the cost from the company invoice: the pieces are worked out for you."
        >
          <LineEditor
            mode="stock-in"
            lines={v.lines}
            onChange={(lines) => set({ lines })}
            currency={currency}
          />
        </Step>

        <Step
          n={3}
          title="Costs & payment"
          done={Boolean(v.supplierId) && linesReady}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={`Paid to ${who} now (${currency})`}
              hint={`Full, part or nothing. The rest is added to what you owe the ${who}.`}
            >
              <input
                inputMode="decimal"
                value={v.paidAmount}
                onChange={(e) => set({ paidAmount: e.target.value })}
                placeholder="0.00"
                className={`${inputCls} text-lg font-semibold`}
              />
            </Field>
            <Field label="Paid by">
              <MethodPicker
                value={v.paymentMethod}
                onChange={(paymentMethod) => set({ paymentMethod })}
              />
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <QuickButton
              onClick={() =>
                set({ paidAmount: goods > 0 ? goods.toFixed(2) : "" })
              }
            >
              Paid in full
            </QuickButton>
            <QuickButton
              onClick={() =>
                set({ paidAmount: goods > 0 ? (goods / 2).toFixed(2) : "" })
              }
            >
              Half
            </QuickButton>
            <QuickButton onClick={() => set({ paidAmount: "" })}>
              Nothing now
            </QuickButton>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field
              label={`Transport / unloading (${currency})`}
              hint="Spread over the products as landed cost. Not owed to the company."
            >
              <input
                inputMode="decimal"
                value={v.transportCost}
                onChange={(e) => set({ transportCost: e.target.value })}
                placeholder="0"
                className={inputCls}
              />
            </Field>
            <Field label="Note">
              <textarea
                rows={2}
                value={v.note}
                onChange={(e) => set({ note: e.target.value })}
                placeholder="Optional: truck no., damaged boxes, anything useful"
                className={inputCls}
              />
            </Field>
          </div>
        </Step>
      </div>

      {/* ---------------- Summary ---------------- */}
      <aside className="lg:sticky lg:top-20 lg:self-start">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-5 py-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Delivery summary
            </p>
            <p className="mt-1 truncate text-base font-semibold text-slate-900">
              {supplier ? supplier.label : `No ${who} chosen`}
            </p>
            {account && account.owed > 0 && (
              <p className="mt-0.5 text-xs text-amber-700">
                You already owe {currency} {money(account.owed)}
              </p>
            )}
            {account && account.owed < 0 && (
              <p className="mt-0.5 text-xs text-emerald-700">
                Advance with {who}: {currency} {money(-account.owed)}
              </p>
            )}
          </div>
          <dl className="space-y-2 px-5 py-4 text-sm">
            <Row label="Products">{filled.length}</Row>
            <Row label="Pieces">{pieces.toLocaleString("en-US")}</Row>
            {sqft > 0 && <Row label="Square feet">{sqftLabel(sqft)}</Row>}
            <div className="flex items-baseline justify-between border-t border-slate-100 pt-3">
              <dt className="font-semibold text-slate-900">Goods value</dt>
              <dd className="text-xl font-bold tabular-nums text-slate-900">
                <span className="mr-1 text-xs font-medium text-slate-400">
                  {currency}
                </span>
                {money(goods)}
              </dd>
            </div>
            {goods > 0 && (
              <>
                <Row
                  label={`Paid now (${PAY_METHODS.find((m) => m.value === v.paymentMethod)?.label})`}
                >
                  <span className="text-emerald-700">{money(paid)}</span>
                </Row>
                <div
                  className={`flex items-baseline justify-between rounded-lg px-3 py-2 ${payable > 0 ? "bg-amber-50" : "bg-emerald-50"}`}
                >
                  <dt
                    className={`font-semibold ${payable > 0 ? "text-amber-800" : "text-emerald-800"}`}
                  >
                    {payable > 0 ? `Owed to ${who}` : "Fully paid"}
                  </dt>
                  <dd
                    className={`font-bold tabular-nums ${payable > 0 ? "text-amber-800" : "text-emerald-800"}`}
                  >
                    {money(Math.max(payable, 0))}
                  </dd>
                </div>
                {owedAfter !== null && owedAfter > 0 && (
                  <Row label={`Total owed to ${who} after`}>
                    <span className="font-semibold">{money(owedAfter)}</span>
                  </Row>
                )}
                {owedAfter !== null && account!.owed < 0 && payable > 0 && (
                  <Row label="Taken from advance">
                    <span className="text-emerald-700">
                      {money(Math.min(payable, -account!.owed))}
                    </span>
                  </Row>
                )}
                {owedAfter !== null && owedAfter < 0 && (
                  <Row label="Advance left after">
                    <span className="font-semibold text-emerald-700">
                      {money(-owedAfter)}
                    </span>
                  </Row>
                )}
              </>
            )}
            {transport > 0 && (
              <div className="border-t border-slate-100 pt-2">
                <Row label="Transport / unloading">{money(transport)}</Row>
                <Row label="Landed cost total">
                  <span className="font-semibold">
                    {money(goods + transport)}
                  </span>
                </Row>
              </div>
            )}
          </dl>

          {overLimit && (
            <p className="mx-5 mb-3 flex items-start gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> This
              takes you over the credit limit of {currency}{" "}
              {money(account!.creditLimit)}.
            </p>
          )}
          {paid > goods + 0.001 && (
            <p className="mx-5 mb-3 flex items-start gap-1.5 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Paid is
              more than the goods value.
            </p>
          )}
          {error && (
            <p className="mx-5 mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {error}
            </p>
          )}

          <SummaryActions
            busy={busy}
            ready={ready}
            label={
              editId
                ? "Resubmit for approval"
                : isAdmin
                  ? "Save and approve"
                  : "Submit for approval"
            }
            help={
              !ready
                ? !v.supplierId
                  ? `Choose the ${who} to continue.`
                  : !linesReady
                    ? "Add at least one product with quantity and cost."
                    : "Paid can't be more than the goods value."
                : isAdmin
                  ? "Approved immediately: stock increases now."
                  : "Stock changes only after the Admin approves."
            }
          />
        </div>
      </aside>
    </form>
  );
}
