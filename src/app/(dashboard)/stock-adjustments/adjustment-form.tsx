"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Info, PackageCheck, PackagePlus, PackageSearch, PackageX, SlidersHorizontal, Trash2, Undo2 } from "lucide-react";
import { saveEntryAction } from "@/app/(dashboard)/entries/actions";
import { Field, LineEditor, duplicateLineKeys, inputCls, newLine, serializeLines, sqftFor, type LineState } from "@/components/entries/form-kit";
import { Step, SummaryActions, SummaryRow as Row } from "@/components/entries/form-steps";
import { DatePicker } from "@/components/ui/date-picker";
import { SCENARIOS, editorSide, expandScenario, isDefaultReason, type Scenario } from "@/lib/adjustment-scenarios";

/** What the adjustment records: one of the everyday situations, opening stock, or free lines. */
export type AdjustmentKind = Scenario | "OPENING" | "CUSTOM";

export interface AdjustmentFormValues {
  date: string;
  kind: AdjustmentKind;
  reason: string;
  note: string;
  lines: LineState[];
}

const OPENING_REASON = "Opening stock";

const KINDS: Array<{ kind: AdjustmentKind; icon: typeof PackagePlus; title: string; text: string }> = [
  { kind: "DAMAGED", icon: ArrowRightLeft, title: SCENARIOS.DAMAGED.title, text: SCENARIOS.DAMAGED.text },
  { kind: "REPLACED", icon: Undo2, title: SCENARIOS.REPLACED.title, text: SCENARIOS.REPLACED.text },
  { kind: "DISCARD", icon: Trash2, title: SCENARIOS.DISCARD.title, text: SCENARIOS.DISCARD.text },
  { kind: "MISSING", icon: PackageX, title: SCENARIOS.MISSING.title, text: SCENARIOS.MISSING.text },
  { kind: "FOUND", icon: PackageSearch, title: SCENARIOS.FOUND.title, text: SCENARIOS.FOUND.text },
  { kind: "OPENING", icon: PackagePlus, title: "Opening stock", text: "Stock on hand before using the system" },
  { kind: "CUSTOM", icon: SlidersHorizontal, title: "Other", text: "Set each line yourself" },
];

const isScenario = (k: AdjustmentKind): k is Scenario => k !== "OPENING" && k !== "CUSTOM";
const defaultReason = (k: AdjustmentKind) => (k === "OPENING" ? OPENING_REASON : isScenario(k) ? SCENARIOS[k].reason : "");

/** The add/remove and bucket every editor line takes for a kind (free lines keep their own). */
function fitLines(kind: AdjustmentKind, lines: LineState[]): LineState[] {
  if (kind === "CUSTOM") return lines;
  const side = kind === "OPENING" ? { direction: "ADD" as const, bucket: undefined } : editorSide(kind);
  return lines.map((l) => ({ ...l, direction: side.direction, ...(side.bucket ? { bucket: side.bucket } : {}) }));
}

export function AdjustmentForm({
  initial,
  currency,
  editId,
  isAdmin,
}: {
  initial: AdjustmentFormValues;
  currency: string;
  editId?: string;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState<AdjustmentFormValues>(() => ({
    ...initial,
    lines: fitLines(initial.kind, initial.lines.length ? initial.lines : [newLine()]),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<AdjustmentFormValues>) => setV((cur) => ({ ...cur, ...patch }));
  // New lines default to "remove from sellable": give them the kind's side.
  const setLines = (lines: LineState[]) => set({ lines: fitLines(v.kind, lines) });
  const opening = v.kind === "OPENING";
  const scenario = isScenario(v.kind) ? v.kind : null;

  function choose(kind: AdjustmentKind) {
    if (kind === v.kind) return;
    // Replace a reason the form filled in; keep one the user typed.
    const keepReason = v.reason.trim() && v.reason.trim() !== OPENING_REASON && !isDefaultReason(v.reason);
    set({ kind, lines: fitLines(kind, v.lines), reason: keepReason ? v.reason : defaultReason(kind) });
  }

  // The ledger lines sent to the server: a situation turns each product into its line(s).
  const ledgerLines = scenario ? expandScenario(scenario, v.lines) : v.lines;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await saveEntryAction(
        "STOCK_ADJUSTMENT",
        { date: v.date, opening, reason: v.reason, note: v.note, lines: serializeLines("adjustment", ledgerLines) },
        editId
      );
      if (!res.ok || !res.id) {
        setError(res.error ?? "Could not save.");
        return;
      }
      router.push(`/stock-adjustments/${res.id}`);
      router.refresh();
    } catch {
      setError("Request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  // Free lines only: sellable removals that have no matching "add to Damaged" line yet.
  const sameStock = (a: LineState, b: LineState) => a.variant?.id === b.variant?.id && a.batch === b.batch;
  const movable =
    v.kind !== "CUSTOM"
      ? []
      : v.lines.filter(
          (l) =>
            l.variant &&
            Number(l.quantity) > 0 &&
            l.bucket === "SELLABLE" &&
            l.direction === "REMOVE" &&
            !v.lines.some((d) => d.bucket === "DAMAGED" && d.direction === "ADD" && sameStock(d, l))
        );
  const moveToDamaged = () =>
    set({
      lines: [
        ...v.lines.filter((l) => l.variant), // drop blank lines
        ...movable.map((l) =>
          newLine({ variant: l.variant, batch: l.batch, unit: l.unit, quantity: l.quantity, bucket: "DAMAGED", direction: "ADD" })
        ),
      ],
    });

  // Net change per stock bucket, in pieces and (for products that have it) sq ft.
  const change = ledgerLines.reduce(
    (a, l) => {
      const pcs = Number(l.quantity);
      if (!l.variant || !(pcs > 0)) return a;
      const signed = l.direction === "ADD" ? pcs : -pcs;
      const b = l.bucket === "SELLABLE" ? a.sellable : a.damaged;
      b.pcs += signed;
      if (l.variant.sqftPerBox !== 1) b.sqft += l.direction === "ADD" ? sqftFor(l.variant, pcs) : -sqftFor(l.variant, pcs);
      b.touched = true;
      return a;
    },
    { sellable: { pcs: 0, sqft: 0, touched: false }, damaged: { pcs: 0, sqft: 0, touched: false } }
  );
  const n = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const signed = (x: number, unit: string) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${n(Math.abs(x))} ${unit}`;

  const filled = v.lines.filter((l) => l.variant);
  const linesReady = filled.length > 0 && filled.every((l) => Number(l.quantity) > 0);
  const dups = duplicateLineKeys(v.lines, "adjustment");
  const reasonReady = v.reason.trim().length >= 3;
  const ready = reasonReady && linesReady && dups.size === 0;
  const dateLabel = v.date
    ? new Date(`${v.date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })
    : "—";
  const chosen = KINDS.find((k) => k.kind === v.kind)!;
  const effect = opening
    ? "Adds the stock and its value. Not counted as profit; cash and the company balance do not change."
    : scenario
      ? SCENARIOS[scenario].effect
      : "Removed stock counts as a loss at average cost, added stock as a gain. Moving to Damaged books the loss now.";
  const productsHint = opening
    ? "Search each product and enter what you have: sq ft or pieces. Leave the cost blank to use the catalog cost."
    : scenario === "REPLACED"
      ? "Enter the pieces the company replaced. They leave Damaged and come back to Sellable. Leave the cost blank to use the average cost."
      : scenario === "DISCARD"
        ? "Enter the damaged pieces being thrown away."
        : scenario
          ? "Search a product and enter the sq ft or pieces."
          : "Search a product, choose add or remove and the stock bucket, then enter sq ft or pieces.";

  return (
    <form onSubmit={submit} className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      {/* ---------------- Steps ---------------- */}
      <div className="min-w-0 space-y-5">
        <Step n={1} title="What happened?" done={reasonReady && Boolean(v.date)}>
          <div className="mb-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {KINDS.map((o) => {
              const active = v.kind === o.kind;
              return (
                <button
                  key={o.kind}
                  type="button"
                  aria-pressed={active}
                  onClick={() => choose(o.kind)}
                  className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                    active ? "border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500" : "border-slate-200 bg-white hover:border-slate-300"
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                      active ? (o.kind === "OPENING" ? "bg-emerald-600 text-white" : "bg-indigo-600 text-white") : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    <o.icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900">{o.title}</span>
                    <span className="block text-xs leading-snug text-slate-500">{o.text}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Date *" hint={opening ? "The day you start using the system" : undefined}>
              <DatePicker required value={v.date} onChange={(date) => set({ date })} className={inputCls} />
            </Field>
            <Field label="Reason *" className="sm:col-span-2" hint="Kept with the entry and shown to the approver">
              <input
                required
                value={v.reason}
                onChange={(e) => set({ reason: e.target.value })}
                placeholder={defaultReason(v.kind) || "e.g. 3 boxes broken while unloading"}
                className={inputCls}
              />
            </Field>
          </div>
        </Step>

        <Step n={2} title={opening ? "Products on hand" : "Products"} done={linesReady && dups.size === 0} hint={productsHint}>
          <LineEditor mode="adjustment" opening={opening} fixedSide={Boolean(scenario)} lines={v.lines} onChange={setLines} currency={currency} />
          {v.kind === "CUSTOM" &&
            (movable.length > 0 ? (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
                <span>
                  Broken but kept? Move {movable.length === 1 ? "this stock" : "these lines"} into Damaged instead of writing{" "}
                  {movable.length === 1 ? "it" : "them"} off.
                </span>
                <button type="button" onClick={moveToDamaged} className="rounded-lg bg-indigo-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-800">
                  Move to Damaged
                </button>
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-500">
                To move stock to Damaged, remove it from Sellable: a &quot;Move to Damaged&quot; button then adds the matching line.
              </p>
            ))}
        </Step>

        <Step n={3} title="Note" done={Boolean(v.note.trim())} hint="Optional: who counted, where it happened, anything useful.">
          <textarea rows={2} value={v.note} onChange={(e) => set({ note: e.target.value })} placeholder="Optional" className={inputCls} />
        </Step>
      </div>

      {/* ---------------- Summary ---------------- */}
      <aside className="lg:sticky lg:top-20 lg:self-start">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-5 py-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Summary</p>
            <p className="mt-1 flex items-center gap-2 text-base font-semibold text-slate-900">
              <chosen.icon className={`h-4 w-4 ${opening ? "text-emerald-600" : "text-indigo-600"}`} />
              {v.kind === "CUSTOM" ? "Stock adjustment" : chosen.title}
            </p>
            {v.reason.trim() !== defaultReason(v.kind) && <p className="mt-0.5 truncate text-xs text-slate-500">{v.reason.trim() || "No reason yet"}</p>}
          </div>
          <dl className="space-y-2 px-5 py-4 text-sm">
            <Row label="Date">{dateLabel}</Row>
            <Row label="Products">{filled.length}</Row>
            {(["sellable", "damaged"] as const).map((b) => {
              const c = change[b];
              if (b === "damaged" && !c.touched) return null;
              const tone = c.pcs > 0 ? "emerald" : c.pcs < 0 ? "red" : "slate";
              const box = { emerald: "bg-emerald-50 text-emerald-800", red: "bg-red-50 text-red-800", slate: "bg-slate-50 text-slate-500" }[tone];
              return (
                <div key={b} className={`rounded-lg px-3 py-2 ${box}`}>
                  <div className="flex items-baseline justify-between">
                    <dt className="font-medium">{b === "sellable" ? (opening ? "Stock on hand" : "Sellable stock") : "Damaged stock"}</dt>
                    <dd className="font-bold tabular-nums">{signed(c.pcs, "pcs")}</dd>
                  </div>
                  {c.sqft !== 0 && <p className="text-right text-xs font-semibold tabular-nums">{signed(c.sqft, "sq ft")}</p>}
                </div>
              );
            })}
          </dl>

          <p className="mx-5 mb-4 flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            {scenario === "REPLACED" || opening ? (
              <PackageCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
            ) : (
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
            {effect}
          </p>
          {error && <p className="mx-5 mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

          <SummaryActions
            busy={busy}
            ready={ready}
            label={editId ? "Resubmit for approval" : isAdmin ? "Save and approve" : "Submit for approval"}
            help={
              !ready
                ? !reasonReady
                  ? "Give the reason (at least 3 characters)."
                  : !linesReady
                    ? "Add at least one product with a quantity."
                    : "Combine the lines that repeat the same product."
                : isAdmin
                  ? "Approved immediately: stock changes now."
                  : "Stock changes only after the Admin approves."
            }
          />
        </div>
      </aside>
    </form>
  );
}
