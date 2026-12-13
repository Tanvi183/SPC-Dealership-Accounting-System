/**
 * Plain-English wording for the audit log: what happened, to what, and which fields changed.
 * The log itself keeps the stable codes (LOGIN_SUCCESS, MoneyEntry...); these only change how
 * they are shown. Pure functions, no database.
 */
import { formatDate, formatDateTime } from "@/lib/format";

/** Actions whose generic wording ("Login success") would read badly. */
const ACTION_LABEL: Record<string, string> = {
  LOGIN_SUCCESS: "Signed in",
  LOGIN_FAILED: "Wrong password",
  LOGIN_LOCKED: "Account locked after wrong passwords",
  LOGIN_BLOCKED_LOCKED: "Sign-in refused: account locked",
  LOGIN_RATE_LIMITED: "Sign-in refused: too many attempts",
  PASSWORD_CHANGED: "Changed password",
  USER_PASSWORD_RESET: "Reset a user's password",
  USER_FORCE_PASSWORD_CHANGE: "Asked user to change password",
  USER_SOFT_DELETED: "Deleted user",
  ADMIN_SEEDED: "Admin account set up",
  REPORT_EXPORTED: "Downloaded",
  COMPANY_STATEMENT_EXPORTED: "Downloaded company statement",
  ENTRY_CREATED: "Created",
  ENTRY_APPROVED: "Approved",
  ENTRY_REJECTED: "Rejected",
  ENTRY_CANCELLED: "Cancelled",
  ENTRY_DELETED: "Deleted",
  ENTRY_RESTORED: "Restored",
  ENTRY_RESUBMITTED: "Resubmitted",
  ENTRY_EDITED_AFTER_APPROVAL: "Edited after approval",
  ENTRY_EDITED_BEFORE_APPROVAL: "Edited before approval",
  ENTRY_CHANGE_REQUESTED: "Asked for a change",
  ENTRY_CHANGE_APPROVED: "Approved a change",
  ENTRY_CHANGE_REJECTED: "Rejected a change",
  CHANGE_REQUEST_CREATED: "Requested a catalog change",
  CHANGE_REQUEST_RESUBMITTED: "Resubmitted a catalog change",
  CHANGE_REQUEST_APPROVED: "Approved a catalog change",
  CHANGE_REQUEST_REJECTED: "Rejected a catalog change",
  ARCHIVE_PURGED: "Deleted forever",
  PERIOD_LOCKED: "Closed month",
  PERIOD_RELOCKED: "Closed month again",
  PERIOD_REOPENED: "Reopened month",
  MONEY_TRANSFERRED: "Moved money",
  MONEY_DEDUCTED: "Took money out",
  INVESTMENT_ADDED: "Added money",
  SETTINGS_UPDATED: "Changed settings",
  SYNC_SETTINGS_UPDATED: "Changed backup settings",
  SYNC_REBUILT: "Rebuilt backup sheet",
  VARIANT_PRICE_UPDATED: "Changed price",
  VARIANT_EXTRAS_UPDATED: "Changed product item details",
};

/** Record types as people call them. */
const ENTITY_LABEL: Record<string, string> = {
  Sale: "Invoice",
  StockIn: "Stock in",
  SaleReturn: "Return",
  StockAdjustment: "Stock adjustment",
  Payment: "Payment",
  Expense: "Expense",
  ExpenseCategory: "Expense category",
  MoneyEntry: "Money entry",
  Customer: "Customer",
  Supplier: "Company",
  Product: "Product",
  Variant: "Product item",
  Category: "Category",
  User: "User",
  Report: "Report",
  Setting: "Settings",
  SyncSetting: "Backup settings",
  PeriodLock: "Month",
  ChangeRequest: "Change request",
  Partner: "Partner",
  PartnerTransaction: "Partner transaction",
};

const ROLE_LABEL: Record<string, string> = { ADMIN: "Admin", MANAGER: "Manager", SHAREHOLDER: "Shareholder" };

/** "SOME_THING_DONE" → "Some thing done". */
function sentence(code: string): string {
  const s = code.toLowerCase().replace(/_/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "paidAmount" / "paid_amount" → "Paid amount". */
/** Field names whose generic wording would mislead. */
const FIELD_LABEL: Record<string, string> = {
  movements: "Stock lines",
  autoApproved: "Approved on saving",
  posted: "Posted",
};

/** Shown already as the record's link, so not repeated among the details. */
const HIDDEN_FIELDS = new Set(["documentNo", "invoiceNo", "id"]);

export function fieldLabel(key: string): string {
  if (FIELD_LABEL[key]) return FIELD_LABEL[key]!;
  const s = key
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/\bid\b/g, "ID")
    .trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function actionLabel(action: string): string {
  if (ACTION_LABEL[action]) return ACTION_LABEL[action]!;
  // Generic "<THING>_<VERB>" codes (PRODUCT_CREATED, CUSTOMER_APPROVED...): the verb is enough,
  // as the record type is shown beside it.
  const m = /^[A-Z]+(?:_[A-Z]+)*?_(CREATED|UPDATED|ARCHIVED|RESTORED|DELETED|APPROVED|REJECTED)$/.exec(action);
  if (m) return sentence(m[1]!);
  return sentence(action);
}

/** For a filter list, where no record type sits beside it: "Product created", not just "Created". */
export function actionOptionLabel(action: string): string {
  return ACTION_LABEL[action] ?? sentence(action);
}

export function entityLabel(entity: string): string {
  return ENTITY_LABEL[entity] ?? fieldLabel(entity);
}

export function roleLabel(role: string): string {
  return ROLE_LABEL[role] ?? sentence(role);
}

/** One value as short text. */
const NUMERIC_FIELD = /(total|amount|price|discount|paid|cost|balance|due|refund|quantity|pieces|value)$/i;

export function valueText(v: unknown, key?: string): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (typeof v === "string") {
    // Stored dates: business dates are midnight Dhaka time, so show the day only.
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v)) {
      return v.endsWith("T18:00:00.000Z") ? formatDate(v) : formatDateTime(v);
    }
    // Status and type codes (PENDING, STOCK_IN, CASH_REFUND).
    if (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/.test(v) && v.length > 2) return sentence(v);
    // Amounts and counts are stored as text ("146250"); IDs and refs are left as they are.
    if (key && NUMERIC_FIELD.test(key) && /^-?\d+(\.\d+)?$/.test(v)) return Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 });
    return v.length > 120 ? `${v.slice(0, 117)}…` : v;
  }
  if (Array.isArray(v)) {
    if (v.length === 0) return "—";
    // Entry lines: "DJ-1-5 × 250 pcs, DJ-2-5 × 40 pcs".
    const lines = v.map((x) => (isPlainObject(x) && typeof x.sku === "string" ? `${x.sku} × ${String(x.pieces ?? x.quantity ?? "?")} pcs` : null));
    if (lines.every((l) => l !== null)) {
      const s = lines.join(", ");
      return s.length > 160 ? `${s.slice(0, 157)}…` : s;
    }
    return `${v.length} item${v.length === 1 ? "" : "s"}`;
  }
  const s = JSON.stringify(v);
  return s.length > 120 ? `${s.slice(0, 117)}…` : s;
}

export interface ChangeLine {
  field: string;
  from?: string;
  to?: string;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * What a log entry recorded, field by field: "Price: 190 → 195" when both sides have the field,
 * otherwise just the value that was recorded. Unchanged fields are left out.
 */
export function describeChanges(before: unknown, after: unknown): ChangeLine[] {
  const b = isPlainObject(before) ? before : null;
  const a = isPlainObject(after) ? after : null;
  if (!b && !a) {
    // A bare value (rare): show it as is.
    const only = after ?? before;
    return only === null || only === undefined ? [] : [{ field: "Details", to: valueText(only) }];
  }
  const keys = [...new Set([...Object.keys(b ?? {}), ...Object.keys(a ?? {})])];
  const out: ChangeLine[] = [];
  for (const k of keys) {
    const inB = b !== null && k in b;
    const inA = a !== null && k in a;
    // An edit stores { changes: { before, after } }: list those fields, not one JSON blob.
    if (HIDDEN_FIELDS.has(k)) continue;
    const nested = (inA ? a![k] : undefined) ?? (inB ? b![k] : undefined);
    if (isPlainObject(nested) && ("before" in nested || "after" in nested)) {
      out.push(...describeChanges(nested.before, nested.after));
      continue;
    }
    // Any other group of values (an approval's results): list its fields one by one.
    if (isPlainObject(nested)) {
      out.push(...describeChanges(inB && isPlainObject(b![k]) ? b![k] : null, inA && isPlainObject(a![k]) ? a![k] : null));
      continue;
    }
    if (inB && inA) {
      if (JSON.stringify(b![k]) === JSON.stringify(a![k])) continue;
      out.push({ field: fieldLabel(k), from: valueText(b![k], k), to: valueText(a![k], k) });
    } else if (inA) {
      if (valueText(a![k], k) === "—") continue; // an empty field on a new record says nothing
      out.push({ field: fieldLabel(k), to: valueText(a![k], k) });
    } else {
      out.push({ field: fieldLabel(k), from: valueText(b![k], k) });
    }
  }
  return out;
}
