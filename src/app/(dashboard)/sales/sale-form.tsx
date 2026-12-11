"use client";

import { RETAIL_SALES } from "@/lib/features";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { DatePicker } from "@/components/ui/date-picker";
import { useToast } from "@/components/toast";
import { useConfirm } from "@/components/confirm-dialog";
import {
  AlertTriangle,
  Loader2,
  ShoppingBag,
  Store,
  UserPlus,
  X,
} from "lucide-react";
import {
  MethodPicker,
  PAY_METHODS,
  QuickButton,
  Step,
  SummaryActions,
  SummaryRow as Row,
} from "@/components/entries/form-steps";
import {
  createPartyAction,
  editApprovedSaleAction,
  saveEntryAction,
} from "@/app/(dashboard)/entries/actions";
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

export interface SaleFormValues {
  date: string;
  /** Retail (walk-in) sale: no customer account, paid in full. */
  walkIn: boolean;
  customerId: string;
  buyerName: string;
  buyerPhone: string;
  buyerAddress: string;
  paidAmount: string;
  paymentMethod: "CASH" | "BANK" | "MOBILE";
  note: string;
  lines: LineState[];
}

export function SaleForm({
  initial,
  customers: initialCustomers,
  customerDues = {},
  currency,
  editId,
  editApproved = false,
  isAdmin,
}: {
  initial: SaleFormValues;
  customers: Option[];
  /** What each customer already owes (before this sale), for the summary. */
  customerDues?: Record<string, number>;
  currency: string;
  editId?: string;
  /** The Admin is correcting an APPROVED invoice in place (a reason is required). */
  editApproved?: boolean;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [v, setV] = useState<SaleFormValues>(
    initial.lines.length ? initial : { ...initial, lines: [newLine()] },
  );
  const [customers, setCustomers] = useState(initialCustomers);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const reasonOk = !editApproved || reason.trim().length >= 3;
  const [adding, setAdding] = useState(false);
  const [addingBusy, setAddingBusy] = useState(false);
  const [newCustomer, setNewCustomer] = useState({
    name: "",
    phone: "",
    address: "",
  });
  const set = (patch: Partial<SaleFormValues>) =>
    setV((cur) => ({ ...cur, ...patch }));

  const filled = v.lines.filter((l) => l.variant);
  const total = useMemo(
    () => v.lines.reduce((a, l) => a + (lineAmount(l) ?? 0), 0),
    [v.lines],
  );
  const discounts = useMemo(
    () =>
      v.lines.reduce(
        (a, l) => a + (l.variant ? Number(l.discount) || 0 : 0),
        0,
      ),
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
  // A retail sale is always paid in full.
  const paid = v.walkIn ? total : Number(v.paidAmount) || 0;
  const due = Math.round((total - paid) * 100) / 100;
  const customer = v.walkIn
    ? undefined
    : customers.find((c) => c.value === v.customerId);
  const previousDue =
    !v.walkIn && v.customerId ? (customerDues[v.customerId] ?? 0) : 0;
  const hasBuyer = v.walkIn || Boolean(v.customerId);
  const linesReady =
    filled.length > 0 &&
    filled.every(
      (l) => previewPieces(l.quantity).pieces && Number(l.unitPrice) > 0,
    );
  const dups = useMemo(() => duplicateLineKeys(v.lines, "sale"), [v.lines]);
  const ready = hasBuyer && linesReady && dups.size === 0 && paid <= total + 0.001 && reasonOk;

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
      setCustomers((cur) => [
        {
          value: res.id!,
          label: res.name ?? newCustomer.name,
          hint: newCustomer.phone || undefined,
        },
        ...cur,
      ]);
      set({ customerId: res.id });
      setAdding(false);
      setNewCustomer({ name: "", phone: "", address: "" });
    } finally {
      setAddingBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    // Ask first: an approved invoice gets its number and takes the stock at once.
    const kind = editApproved ? "edit" : editId ? "resubmit" : "create";
    const buyer = v.walkIn ? v.buyerName.trim() || "Walk-in customer" : (customer?.label ?? "");
    const rows: Array<[string, string]> = [
        ["Customer", buyer],
        ["Products", String(filled.length)],
        ["Quantity", sqft > 0 ? `${sqftLabel(sqft)} (${pieces.toLocaleString("en-US")} pcs)` : `${pieces.toLocaleString("en-US")} pcs`],
        ["Total", `${currency} ${money(total)}`],
        ["Received now", `${currency} ${money(paid)}`],
        ...(due > 0 ? ([["Due", `${currency} ${money(due)}`]] as Array<[string, string]>) : []),
      ];
    const note =
        kind === "edit"
          ? "It keeps its invoice number; stock and the customer's due are updated now."
          : isAdmin && kind === "create"
            ? "It is approved at once: the invoice gets its number and the stock goes down."
            : "It goes to the Admin for approval.";
    const ok = await confirm({
      tone: "info",
      title: kind === "edit" ? "Save changes to this invoice?" : kind === "resubmit" ? "Resubmit this sale?" : "Create this invoice?",
      text: (
        <div>
          <table className="w-full text-sm">
            <tbody>
              {rows.map(([k, val]) => (
                <tr key={k}>
                  <td className="py-1 text-left text-slate-500">{k}</td>
                  <td className="py-1 text-right font-semibold">{val}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-[13px] text-slate-500">{note}</p>
        </div>
      ),
      confirmText: kind === "edit" ? "Yes, save changes" : kind === "resubmit" ? "Yes, resubmit" : "Yes, create invoice",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const input = {
          date: v.date,
          walkIn: v.walkIn,
          ...(v.walkIn
            ? {
                buyerName: v.buyerName,
                buyerPhone: v.buyerPhone,
                buyerAddress: v.buyerAddress,
              }
            : { customerId: v.customerId }),
          paidAmount: v.walkIn ? total.toFixed(2) : v.paidAmount,
          paymentMethod: v.paymentMethod,
          note: v.note,
          lines: serializeLines("sale", v.lines),
        };
      const res =
        editApproved && editId
          ? await editApprovedSaleAction(editId, input, reason)
          : await saveEntryAction("SALE", input, editId);
      if (!res.ok || !res.id) {
        setError(res.error ?? "Could not save.");
        toast(res.error ?? "Could not save the invoice.", "error");
        return;
      }
      toast(
        kind === "edit"
          ? "Invoice updated successfully."
          : res.status === "APPROVED"
            ? "Invoice created successfully."
            : kind === "resubmit"
              ? "Sale resubmitted for approval."
              : "Sale saved and sent for approval."
      );
      router.push(`/sales/${res.id}`);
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
        <Step n={1} title="Customer" done={hasBuyer}>
          {/* Retail selling is switched off in lib/features; a saved retail sale can still be fixed. */}
          {(RETAIL_SALES || initial.walkIn) && (
          <div className="mb-4 grid gap-2 sm:grid-cols-2">
            {[
              {
                walkIn: false,
                icon: Store,
                title: "Shop customer",
                text: "Regular account: can buy on due",
              },
              {
                walkIn: true,
                icon: ShoppingBag,
                title: "Retail (walk-in)",
                text: "One-time buyer: paid in full",
              },
            ].map((o) => (
              <button
                key={o.title}
                type="button"
                aria-pressed={v.walkIn === o.walkIn}
                onClick={() => {
                  set({ walkIn: o.walkIn });
                  setAdding(false);
                }}
                className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-left transition ${
                  v.walkIn === o.walkIn
                    ? "border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <o.icon
                  className={`h-5 w-5 shrink-0 ${v.walkIn === o.walkIn ? "text-indigo-700" : "text-slate-400"}`}
                />
                <span>
                  <span className="block text-sm font-semibold text-slate-900">
                    {o.title}
                  </span>
                  <span className="block text-xs text-slate-500">{o.text}</span>
                </span>
              </button>
            ))}
          </div>
          )}
          {v.walkIn ? (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Buyer name" hint="Optional: printed on the invoice">
                <input
                  value={v.buyerName}
                  onChange={(e) => set({ buyerName: e.target.value })}
                  placeholder="Walk-in customer"
                  className={inputCls}
                />
              </Field>
              <Field label="Phone">
                <input
                  value={v.buyerPhone}
                  onChange={(e) => set({ buyerPhone: e.target.value })}
                  inputMode="tel"
                  placeholder="01XXXXXXXXX"
                  className={inputCls}
                />
              </Field>
              <Field label="Date *">
                <DatePicker required value={v.date} onChange={(date) => set({ date })} className={inputCls} />
              </Field>
              <Field label="Address / delivery to" className="sm:col-span-3">
                <input
                  value={v.buyerAddress}
                  onChange={(e) => set({ buyerAddress: e.target.value })}
                  placeholder="Optional"
                  className={inputCls}
                />
              </Field>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Customer *" className="sm:col-span-2">
                <SearchSelect
                  options={customers}
                  value={v.customerId}
                  onChange={(customerId) => set({ customerId })}
                  placeholder="Search by name or phone"
                />
              </Field>
              <Field label="Date *">
                <DatePicker required value={v.date} onChange={(date) => set({ date })} className={inputCls} />
              </Field>
            </div>
          )}
          {v.walkIn ? (
            <button
              type="button"
              onClick={() => {
                // Buyer wants credit: a due needs a customer account, so move to one and keep what was typed.
                setNewCustomer({ name: v.buyerName, phone: v.buyerPhone, address: v.buyerAddress });
                set({ walkIn: false, customerId: "" });
                setAdding(true);
              }}
              className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700 hover:underline"
            >
              <UserPlus className="h-4 w-4" /> Buyer wants credit? Create a customer
            </button>
          ) : !adding ? (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700 hover:underline"
            >
              <UserPlus className="h-4 w-4" /> New customer
            </button>
          ) : (
            <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/50 p-4">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-sm font-semibold text-slate-800">
                  New customer
                </p>
                <button
                  type="button"
                  onClick={() => setAdding(false)}
                  className="rounded-md p-1 text-slate-500 hover:bg-white"
                  aria-label="Close new customer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Name *">
                  <input
                    autoFocus
                    value={newCustomer.name}
                    onChange={(e) =>
                      setNewCustomer({ ...newCustomer, name: e.target.value })
                    }
                    className={inputCls}
                  />
                </Field>
                <Field label="Phone">
                  <input
                    value={newCustomer.phone}
                    onChange={(e) =>
                      setNewCustomer({ ...newCustomer, phone: e.target.value })
                    }
                    inputMode="tel"
                    placeholder="01XXXXXXXXX"
                    className={inputCls}
                  />
                </Field>
                <Field label="Address">
                  <input
                    value={newCustomer.address}
                    onChange={(e) =>
                      setNewCustomer({
                        ...newCustomer,
                        address: e.target.value,
                      })
                    }
                    className={inputCls}
                  />
                </Field>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={addingBusy}
                  onClick={addCustomer}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-60"
                >
                  {addingBusy && <Loader2 className="h-4 w-4 animate-spin" />}{" "}
                  Add and select
                </button>
                {!isAdmin && (
                  <span className="text-xs text-slate-500">
                    The Admin approves new customers before the sale is
                    approved.
                  </span>
                )}
              </div>
            </div>
          )}
        </Step>

        <Step
          n={2}
          title="Products"
          done={linesReady}
          hint="Search a product and enter the sq ft (or pieces): the pieces are worked out for you. Price comes from the catalog; change it only if agreed."
        >
          <LineEditor
            mode="sale"
            lines={v.lines}
            onChange={(lines) => set({ lines })}
            currency={currency}
          />
        </Step>

        <Step n={3} title="Payment" done={hasBuyer && linesReady}>
          {v.walkIn ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={`Received now (${currency})`}
                hint="Retail sales are paid in full."
              >
                <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-lg font-semibold tabular-nums text-emerald-800">
                  {money(total)}
                </p>
              </Field>
              <Field label="Received by">
                <MethodPicker
                  value={v.paymentMethod}
                  onChange={(paymentMethod) => set({ paymentMethod })}
                />
              </Field>
            </div>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label={`Received now (${currency})`}
                  hint="Full, part or nothing. The rest is added to the customer's due."
                >
                  <input
                    inputMode="decimal"
                    value={v.paidAmount}
                    onChange={(e) => set({ paidAmount: e.target.value })}
                    placeholder="0.00"
                    className={`${inputCls} text-lg font-semibold`}
                  />
                </Field>
                <Field label="Received by">
                  <MethodPicker
                    value={v.paymentMethod}
                    onChange={(paymentMethod) => set({ paymentMethod })}
                  />
                </Field>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <QuickButton
                  onClick={() =>
                    set({ paidAmount: total > 0 ? total.toFixed(2) : "" })
                  }
                >
                  Paid in full
                </QuickButton>
                <QuickButton
                  onClick={() =>
                    set({ paidAmount: total > 0 ? (total / 2).toFixed(2) : "" })
                  }
                >
                  Half
                </QuickButton>
                <QuickButton onClick={() => set({ paidAmount: "" })}>
                  Nothing now
                </QuickButton>
              </div>
            </>
          )}
          <Field label="Note" className="mt-4">
            <textarea
              rows={2}
              value={v.note}
              onChange={(e) => set({ note: e.target.value })}
              placeholder="Optional: delivery, promise to pay, anything useful"
              className={inputCls}
            />
          </Field>
        </Step>
      </div>

      {/* ---------------- Summary ---------------- */}
      <aside className="lg:sticky lg:top-20 lg:self-start">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-5 py-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Order summary
            </p>
            <p className="mt-1 truncate text-base font-semibold text-slate-900">
              {v.walkIn
                ? v.buyerName.trim() || "Walk-in customer"
                : customer
                  ? customer.label
                  : "No customer chosen"}
            </p>
            {v.walkIn && (
              <p className="mt-0.5 text-xs text-slate-500">
                Retail sale · paid in full
              </p>
            )}
            {customer && previousDue > 0 && (
              <p className="mt-0.5 text-xs text-amber-700">
                Already owes {currency} {money(previousDue)}
              </p>
            )}
          </div>
          <dl className="space-y-2 px-5 py-4 text-sm">
            <Row label="Products">{filled.length}</Row>
            <Row label="Pieces">{pieces.toLocaleString("en-US")}</Row>
            {sqft > 0 && <Row label="Square feet">{sqftLabel(sqft)}</Row>}
            {discounts > 0 && <Row label="Discounts">− {money(discounts)}</Row>}
            <div className="flex items-baseline justify-between border-t border-slate-100 pt-3">
              <dt className="font-semibold text-slate-900">Invoice total</dt>
              <dd className="text-xl font-bold tabular-nums text-slate-900">
                <span className="mr-1 text-xs font-medium text-slate-400">
                  {currency}
                </span>
                {money(total)}
              </dd>
            </div>
            <Row
              label={`Received (${PAY_METHODS.find((m) => m.value === v.paymentMethod)?.label})`}
            >
              <span className="text-emerald-700">{money(paid)}</span>
            </Row>
            <div
              className={`flex items-baseline justify-between rounded-lg px-3 py-2 ${due > 0 ? "bg-amber-50" : "bg-emerald-50"}`}
            >
              <dt
                className={`font-semibold ${due > 0 ? "text-amber-800" : "text-emerald-800"}`}
              >
                {due > 0 ? "Due on this sale" : "Fully paid"}
              </dt>
              <dd
                className={`font-bold tabular-nums ${due > 0 ? "text-amber-800" : "text-emerald-800"}`}
              >
                {money(Math.max(due, 0))}
              </dd>
            </div>
            {customer && previousDue + Math.max(due, 0) > 0 && (
              <Row label="Customer's total due after">
                <span className="font-semibold">
                  {money(previousDue + Math.max(due, 0))}
                </span>
              </Row>
            )}
          </dl>

          {paid > total + 0.001 && (
            <p className="mx-5 mb-3 flex items-start gap-1.5 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Received
              is more than the invoice total.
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
                placeholder="e.g. Customer took 10 pieces more"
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
                ? !hasBuyer
                  ? RETAIL_SALES
                    ? "Choose a customer, or switch to Retail (walk-in)."
                    : "Choose a customer."
                  : !linesReady
                    ? "Add at least one product with pieces and a price."
                    : dups.size > 0
                      ? "Combine the lines that repeat the same product."
                      : !reasonOk
                        ? "Write the reason for the change."
                        : "Received can't be more than the total."
                : editApproved
                  ? "Keeps its invoice number: stock and the customer's due update now."
                  : isAdmin
                  ? "Approved immediately: invoice number and stock now."
                  : "Stock and dues change only after the Admin approves."
            }
          />
        </div>
      </aside>
    </form>
  );
}
