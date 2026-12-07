/**
 * The everyday stock situations an adjustment records, each as a fixed set of ledger lines.
 * The form asks "what happened?" and builds the lines; the server sees ordinary adjustment lines.
 *
 *  DAMAGED  : found broken in our stock      -> remove Sellable, add Damaged (loss booked now)
 *  REPLACED : company swapped damaged pieces -> remove Damaged, add Sellable at cost (cancels the loss)
 *  DISCARD  : damaged pieces thrown away     -> remove Damaged (already worth 0: no change in profit)
 *  MISSING  : lost, stolen or short count    -> remove Sellable (loss at average cost)
 *  FOUND    : extra pieces in a count        -> add Sellable (gain at average cost)
 */

export type Bucket = "SELLABLE" | "DAMAGED";
export type Direction = "ADD" | "REMOVE";
export type Scenario = "DAMAGED" | "REPLACED" | "DISCARD" | "MISSING" | "FOUND";

export interface ScenarioInfo {
  title: string;
  text: string;
  reason: string;
  /** Ledger lines made for each product the user enters, in order. */
  lines: Array<{ bucket: Bucket; direction: Direction }>;
  /** What the result means for profit, shown in the form. */
  effect: string;
}

export const SCENARIOS: Record<Scenario, ScenarioInfo> = {
  DAMAGED: {
    title: "Damaged in stock",
    text: "Broken pieces: move from Sellable to Damaged",
    reason: "Found damaged in stock",
    lines: [
      { bucket: "SELLABLE", direction: "REMOVE" },
      { bucket: "DAMAGED", direction: "ADD" },
    ],
    effect: "Sellable goes down and the pieces wait in Damaged. Their cost counts as a loss now.",
  },
  REPLACED: {
    title: "Replaced by company",
    text: "Damaged pieces swapped for good ones",
    reason: "Replaced by company",
    lines: [
      { bucket: "DAMAGED", direction: "REMOVE" },
      { bucket: "SELLABLE", direction: "ADD" },
    ],
    effect: "Damaged goes down and good pieces join Sellable. Their cost cancels the earlier loss. Nothing is owed to the company.",
  },
  DISCARD: {
    title: "Throw away damaged",
    text: "Damaged pieces the company will not take back",
    reason: "Damaged pieces thrown away",
    lines: [{ bucket: "DAMAGED", direction: "REMOVE" }],
    effect: "Damaged goes down. Profit does not change: the loss was booked when they were moved to Damaged.",
  },
  MISSING: {
    title: "Missing or short",
    text: "Lost, stolen, or fewer than recorded",
    reason: "Missing in stock count",
    lines: [{ bucket: "SELLABLE", direction: "REMOVE" }],
    effect: "Sellable goes down. Their cost counts as a loss.",
  },
  FOUND: {
    title: "Found extra",
    text: "More pieces than recorded in a count",
    reason: "Extra found in stock count",
    lines: [{ bucket: "SELLABLE", direction: "ADD" }],
    effect: "Sellable goes up. Their cost counts as a gain.",
  },
};

export const SCENARIO_KEYS = Object.keys(SCENARIOS) as Scenario[];
const DEFAULT_REASONS = new Set(SCENARIO_KEYS.map((k) => SCENARIOS[k].reason));

/** True when the reason is still one the form filled in (so switching may replace it). */
export function isDefaultReason(reason: string): boolean {
  return DEFAULT_REASONS.has(reason.trim());
}

/** The line the user edits for a scenario: its Sellable side, so the stock shown and the cost field fit. */
export function editorSide(s: Scenario): { bucket: Bucket; direction: Direction } {
  return SCENARIOS[s].lines.find((l) => l.bucket === "SELLABLE") ?? SCENARIOS[s].lines[0]!;
}

/**
 * Turns the products the user entered into the scenario's ledger lines. A typed cost goes only on
 * the line that adds Sellable stock (it is the value the pieces come back at).
 */
export function expandScenario<L extends { bucket: Bucket; direction: Direction; boxCost: string }>(s: Scenario, lines: L[]): L[] {
  return lines.flatMap((l) =>
    SCENARIOS[s].lines.map((side) => ({
      ...l,
      bucket: side.bucket,
      direction: side.direction,
      boxCost: side.bucket === "SELLABLE" && side.direction === "ADD" ? l.boxCost : "",
    }))
  );
}

/** Names a saved adjustment by its lines ("Replaced by company"), or null when it is a mix. */
export function describeAdjustment(items: Array<{ bucket: Bucket; quantity: { isNegative(): boolean } }>, isOpening = false): string | null {
  if (isOpening) return "Opening stock";
  const kinds = new Set(items.map((i) => `${i.bucket}:${i.quantity.isNegative() ? "REMOVE" : "ADD"}`));
  for (const k of SCENARIO_KEYS) {
    const want = new Set(SCENARIOS[k].lines.map((l) => `${l.bucket}:${l.direction}`));
    if (want.size === kinds.size && [...want].every((x) => kinds.has(x))) return SCENARIOS[k].title;
  }
  return null;
}
