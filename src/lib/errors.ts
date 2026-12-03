/**
 * An error whose message is safe and useful to show the user as-is (a broken business rule such
 * as "March 2026 is closed" or "Only 3 boxes in stock"). handleActionError returns its message
 * instead of the generic fallback. Never put secrets or internal details in these messages.
 */
export class UserFacingError extends Error {
  readonly userFacing = true;
  constructor(message: string) {
    super(message);
    this.name = "UserFacingError";
  }
}

/** A workflow rule was broken: wrong status, already decided, missing reason, not the owner. */
export class EntryWorkflowError extends UserFacingError {
  constructor(message: string) {
    super(message);
    this.name = "EntryWorkflowError";
  }
}

/** The entry's date falls in a closed (locked) month. */
export class PeriodLockedError extends UserFacingError {
  readonly month: string;
  constructor(month: string) {
    super(
      `The accounting period ${month} is closed. Nothing dated in it can be created, changed or approved unless an Admin reopens it.`
    );
    this.name = "PeriodLockedError";
    this.month = month;
  }
}

/** Approving or reversing would take a stock bucket below zero. */
export class InsufficientStockError extends UserFacingError {
  readonly shortages: StockShortage[];
  constructor(shortages: StockShortage[]) {
    const lines = shortages.map(
      (s) =>
        `${s.label ?? s.variantId}${s.batch ? ` (batch ${s.batch})` : ""} ${s.bucket.toLowerCase()}: ` +
        `${s.available} available, ${s.required} needed`
    );
    super(`Not enough stock. ${lines.join("; ")}.`);
    this.name = "InsufficientStockError";
    this.shortages = shortages;
  }
}

export interface StockShortage {
  variantId: string;
  label?: string;
  batch: string;
  bucket: "SELLABLE" | "DAMAGED";
  available: string;
  required: string;
}

export function isUserFacingError(error: unknown): error is UserFacingError {
  return error instanceof UserFacingError;
}
