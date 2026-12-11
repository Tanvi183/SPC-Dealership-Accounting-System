"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Building2, Plus, Trash2 } from "lucide-react";
import { editApprovedStockInAction, saveEntryAction } from "@/app/(dashboard)/entries/actions";
import { newCost, type CostRow } from "./cost-row";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Field,
  LineEditor,
  SearchSelect,
  inputCls,
  duplicateLineKeys,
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
  costs: CostRow[];
  paidAmount: string;
  /** Discount the company gave on this delivery. */
  discount: string;
  paymentMethod: "CASH" | "BANK" | "MOBILE";
  note: string;
  lines: LineState[];
}

/** What is already owed to each company and its credit limit (only for roles that may see cost). */
export type SupplierAccount = {
  owed: number;
  creditLimit: number;
  termsDays: number;
};

export function StockInForm({
  initial,
  suppliers,
  accounts,
  categories,
  currency,
  editId,
  editApproved = false,
  isAdmin,
  today,
}: {
  initial: StockInFormValues;
  suppliers: Option[];
  accounts?: Record<string, SupplierAccount>;
  /** Expense categories a delivery cost can go under. */
  categories: Option[];
  currency: string;
  editId?: string;
  /** The Admin is correcting an APPROVED delivery in place (a reason is required). */
  editApproved?: boolean;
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
  const [reason, setReason] = useState("");
  const reasonOk = !editApproved || reason.trim().length >= 3;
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
  // A row counts once it has anything in it; a half-filled row blocks saving.
  const usedCosts = v.costs.filter((c) => c.categoryId || Number(c.amount) > 0 || c.payee.trim());
  const costTotal = usedCosts.reduce((a, c) => a + (Number(c.amount) || 0), 0);
  const costsReady = usedCosts.every((c) => c.categoryId && Number(c.amount) > 0);
  const setCost = (key: string, patch: Partial<CostRow>) => set({ costs: v.costs.map((c) => (c.key === key ? { ...c, ...patch } : c)) });
  const paid = Number(v.paidAmount) || 0;
  const discount = Number(v.discount) || 0;
  const payable = Math.round((goods - paid - discount) * 100) / 100;
  const supplier = suppliers.find((s) => s.value === v.supplierId);
  const account = v.supplierId ? accounts?.[v.supplierId] : undefined;
  const owedAfter = account ? account.owed + Math.max(payable, 0) : null;
  // An advance with the company pays for the delivery first.
  const advanceAvail = account && account.owed < 0 ? -account.owed : 0;
  const advanceUsed =
    Math.round(Math.min(Math.max(payable, 0), advanceAvail) * 100) / 100;
  const stillToPay =
    Math.round((Math.max(payable, 0) - advanceUsed) * 100) / 100;
  // Due date: delivery date + the company's payment terms.
  const dueOn = (() => {
    if (
      !account ||
      account.termsDays <= 0 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(v.date)
    )
      return null;
    const [y, m, d] = v.date.split("-").map(Number) as [number, number, number];
    return new Date(
      Date.UTC(y, m - 1, d + account.termsDays),
    ).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  })();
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
  const dups = useMemo(() => duplicateLineKeys(v.lines, "stock-in"), [v.lines]);
  const ready =
    Boolean(v.supplierId) &&
    linesReady &&
    dups.size === 0 &&
    costsReady &&
    paid + discount <= goods + 0.001 &&
    reasonOk;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const input = {
        date: v.date,
        supplierId: v.supplierId,
        supplierRef: v.supplierRef,
        costs: usedCosts.map((c) => ({ categoryId: c.categoryId, amount: c.amount, method: c.method, payee: c.payee })),
        paidAmount: v.paidAmount,
        discount: v.discount,
        paymentMethod: v.paymentMethod,
        note: v.note,
        lines: serializeLines("stock-in", v.lines),
      };
      const res =
        editApproved && editId
          ? await editApprovedStockInAction(editId, input, reason)
          : await saveEntryAction("STOCK_IN", input, editId);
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
              <DatePicker
                required
                value={v.date}
                onChange={(date) => set({ date })}
                today={today}
                className={inputCls}
              />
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
          <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
            <p className="text-sm font-semibold text-emerald-900">Discount from the {who} (optional)</p>
            <p className="mt-0.5 text-xs text-emerald-800/80">
              When the {who} lets you off part of the bill. It lowers what you owe, is not paid, and counts as a gain in profit.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label={`Discount (${currency})`}>
                <input
                  inputMode="decimal"
                  value={v.discount}
                  onChange={(e) => set({ discount: e.target.value })}
                  placeholder="0.00"
                  className={inputCls}
                />
              </Field>
              <div className="flex flex-wrap items-end gap-2 pb-0.5">
                {stillToPay > 0 && (
                  <QuickButton onClick={() => set({ discount: (Math.round((discount + stillToPay) * 100) / 100).toFixed(2) })}>
                    Discount what is left {money(stillToPay)}
                  </QuickButton>
                )}
                {discount > 0 && <QuickButton onClick={() => set({ discount: "" })}>No discount</QuickButton>}
              </div>
            </div>
            {paid + discount > goods + 0.001 && (
              <p className="mt-2 text-xs font-medium text-red-700">Paid now plus the discount is more than the goods value.</p>
            )}
          </div>
          <div className="mt-5 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-800">Delivery costs</p>
                <p className="text-xs text-slate-500">
                  Truck fare, unloading, labour... Each is paid separately (not owed to the {who}) and goes into Expenses.
                </p>
              </div>
              <button
                type="button"
                onClick={() => set({ costs: [...v.costs, newCost()] })}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-4 w-4" /> Add cost
              </button>
            </div>
            {v.costs.length > 0 && (
              <ul className="mt-3 space-y-2">
                {v.costs.map((c) => (
                  <li key={c.key} className="grid items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-2 sm:grid-cols-[minmax(0,1.2fr)_120px_minmax(0,1fr)_110px_auto]">
                    <select
                      value={c.categoryId}
                      onChange={(e) => setCost(c.key, { categoryId: e.target.value })}
                      aria-label="Cost category"
                      className={inputCls}
                    >
                      <option value="">Category *</option>
                      {categories.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <input
                      inputMode="decimal"
                      value={c.amount}
                      onChange={(e) => setCost(c.key, { amount: e.target.value })}
                      placeholder={`Amount (${currency})`}
                      aria-label="Cost amount"
                      className={`${inputCls} tabular-nums`}
                    />
                    <input
                      value={c.payee}
                      onChange={(e) => setCost(c.key, { payee: e.target.value })}
                      placeholder="Paid to (optional)"
                      aria-label="Paid to"
                      className={inputCls}
                    />
                    <select
                      value={c.method}
                      onChange={(e) => setCost(c.key, { method: e.target.value as CostRow["method"] })}
                      aria-label="Paid from"
                      className={inputCls}
                    >
                      {PAY_METHODS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => set({ costs: v.costs.filter((x) => x.key !== c.key) })}
                      className="justify-self-end rounded-md p-2 text-slate-400 hover:bg-slate-100 hover:text-red-600"
                      aria-label="Remove cost"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!costsReady && <p className="mt-2 text-xs text-amber-700">Each delivery cost needs a category and an amount, or remove it.</p>}
          </div>
          <div className="mt-4">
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
                {discount > 0 && (
                  <Row label={`Discount from ${who}`}>
                    <span className="text-emerald-700">{money(discount)}</span>
                  </Row>
                )}
                {advanceUsed > 0 && (
                  <Row label="Taken from advance">
                    <span className="text-emerald-700">
                      {money(advanceUsed)}
                    </span>
                  </Row>
                )}
                <div
                  className={`flex items-baseline justify-between rounded-lg px-3 py-2 ${stillToPay > 0 ? "bg-amber-50" : "bg-emerald-50"}`}
                >
                  <dt
                    className={`font-semibold ${stillToPay > 0 ? "text-amber-800" : "text-emerald-800"}`}
                  >
                    {stillToPay > 0 ? "Still to pay" : "Fully paid"}
                  </dt>
                  <dd
                    className={`font-bold tabular-nums ${stillToPay > 0 ? "text-amber-800" : "text-emerald-800"}`}
                  >
                    {money(stillToPay)}
                  </dd>
                </div>
                {stillToPay > 0 && dueOn && (
                  <p className="-mt-1 text-right text-xs text-slate-500">
                    Due by {dueOn} · {account!.termsDays}-day terms
                  </p>
                )}
                {owedAfter !== null && account!.owed > 0 && (
                  <Row label={`Total owed to ${who} after`}>
                    <span className="font-semibold">{money(owedAfter)}</span>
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
            {costTotal > 0 && (
              <div className="border-t border-slate-100 pt-2">
                <Row label={`Delivery costs (${usedCosts.length})`}>{money(costTotal)}</Row>
                <p className="mt-1 text-xs text-slate-500">Paid separately and shown in Expenses.</p>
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
          {editApproved && (
            <label className="mx-5 mb-3 block">
              <span className="mb-1 block text-xs font-semibold text-slate-700">Reason for the change *</span>
              <textarea
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={500}
                placeholder="e.g. Wrong quantity typed for DJ-6605-9"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
              />
              <span className="mt-1 block text-[11px] text-slate-500">Saved in the Audit Log with the old and new values.</span>
            </label>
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
              editApproved
                ? "Save changes"
                : editId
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
                    : dups.size > 0
                      ? "Combine the lines that repeat the same product."
                      : !costsReady
                        ? "Finish or remove the delivery costs."
                        : !reasonOk
                          ? "Write the reason for the change."
                          : "Paid can't be more than the goods value."
                : editApproved
                  ? "Stays approved: stock, cost per piece and the company balance update now."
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
