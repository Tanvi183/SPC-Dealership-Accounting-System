import { dec } from "@/lib/money";

/**
 * Rules for Manager catalog change requests (pure functions, unit-tested).
 *
 * An UPDATE_* request stores the full proposed values plus `base`: the record's values when the
 * request was made. At approval only the fields the Manager actually changed (proposed != base)
 * are applied, so newer Admin edits to other fields are kept. If one of those changed fields was
 * also changed by someone else since (current != base), approval is refused instead of silently
 * overwriting it.
 */

export interface CategoryFieldDef {
  key: string;
  label: string;
  type?: "text" | "number";
  required?: boolean;
}

export type FieldValues = Record<string, unknown>;

/** Fields compared as numbers ("10.50" equals 10.5); everything else is compared as text/JSON. */
const NUMERIC_KEYS = new Set(["unitsPerBox", "sqftPerBox", "purchasePrice", "sellingPrice", "lowStockLevel"]);

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined && v !== "")
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Canonical form of a field value for equality checks. */
export function normalizeFieldValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return "";
  if (NUMERIC_KEYS.has(key)) {
    const s = String(value).trim();
    if (s === "") return "";
    try {
      return dec(s).toString();
    } catch {
      return s;
    }
  }
  if (typeof value === "object") return stableStringify(value);
  return String(value).trim();
}

export function sameValue(key: string, a: unknown, b: unknown): boolean {
  return normalizeFieldValue(key, a) === normalizeFieldValue(key, b);
}

/**
 * Keys the request changes. Without a base (requests made before this rule existed) every key
 * present in the proposal counts as changed.
 */
export function changedKeys(keys: readonly string[], proposed: FieldValues, base: FieldValues | undefined): string[] {
  return keys.filter((k) => proposed[k] !== undefined && (!base || !sameValue(k, proposed[k], base[k])));
}

export interface FieldConflict {
  key: string;
  now: string;
  was: string;
}

/**
 * Changed keys whose current value differs from the base (someone else changed them since the
 * request) and is not already the proposed value.
 */
export function findConflicts(
  keys: readonly string[],
  current: FieldValues,
  base: FieldValues | undefined,
  proposed: FieldValues
): FieldConflict[] {
  if (!base) return [];
  return keys
    .filter((k) => !sameValue(k, current[k], base[k]) && !sameValue(k, current[k], proposed[k]))
    .map((k) => ({ key: k, now: normalizeFieldValue(k, current[k]), was: normalizeFieldValue(k, base[k]) }));
}

/** Human message for conflicts, shown to the Admin. */
export function describeConflicts(conflicts: FieldConflict[]): string {
  const list = conflicts.map((c) => `${c.key} (was ${c.was || "empty"} when requested, now ${c.now || "empty"})`);
  return (
    `This request is out of date: ${list.join(", ")} changed after it was made. ` +
    "Reject it with a note so the Manager can resubmit against the current values."
  );
}

/** Reads a category's stored field definitions defensively. */
export function readFieldDefinitions(value: unknown): CategoryFieldDef[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === "object")
    .map((f) => ({
      key: String(f.key ?? ""),
      label: String(f.label ?? f.key ?? ""),
      type: f.type === "number" ? ("number" as const) : ("text" as const),
      required: Boolean(f.required),
    }))
    .filter((f) => f.key !== "");
}

/** Reads a variant's attributes JSON as a string map. */
export function readAttributes(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== null && v !== undefined) out[k] = String(v);
  }
  return out;
}

/**
 * Checks attributes against the category's current fields: required fields present, number
 * fields numeric. Returns the first problem as a message, or null when valid.
 */
export function validateAttributes(
  fieldDefs: CategoryFieldDef[],
  attributes: Record<string, string>,
  categoryName: string
): string | null {
  for (const field of fieldDefs) {
    const val = String(attributes[field.key] ?? "").trim();
    if (field.required && !val) return `Custom field "${field.label}" is required for ${categoryName}.`;
    if (val && field.type === "number" && !Number.isFinite(Number(val))) {
      return `Custom field "${field.label}" must be a valid number.`;
    }
  }
  return null;
}

/**
 * New attributes for a variant: values for the category's current fields come from `incoming`;
 * keys that are not (or no longer) category fields are kept from `existing` so no data is lost.
 */
export function mergeAttributes(
  fieldDefs: CategoryFieldDef[],
  existing: Record<string, string>,
  incoming: Record<string, string>
): Record<string, string> {
  const kept = { ...existing };
  for (const f of fieldDefs) delete kept[f.key];
  const next: Record<string, string> = { ...kept };
  for (const f of fieldDefs) {
    const v = String(incoming[f.key] ?? "").trim();
    if (v) next[f.key] = v;
  }
  return next;
}

/** Field keys an UPDATE request of each kind may change. */
export const UPDATE_KEYS = {
  UPDATE_CATEGORY: ["name", "description", "fieldDefinitions"],
  UPDATE_PRODUCT: ["categoryId", "code", "name", "description"],
  UPDATE_VARIANT: ["sku", "unitsPerBox", "sqftPerBox", "purchasePrice", "sellingPrice", "lowStockLevel", "attributes"],
} as const;
