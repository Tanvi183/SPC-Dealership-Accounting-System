import type { EntryStatus, Prisma, Role } from "@prisma/client";

export type Tx = Prisma.TransactionClient;

/** Every kind of business entry that goes through the approval lifecycle. */
export type EntryType =
  | "STOCK_IN"
  | "SALE"
  | "SALE_RETURN"
  | "STOCK_ADJUSTMENT"
  | "EXPENSE"
  | "PAYMENT"
  | "PARTNER_TRANSACTION";

/** The user performing a workflow step, verified against the database by the server action. */
export interface EntryActor {
  id: string;
  role: Role;
  ip?: string | null;
}

/** The fields the engine needs from any entry, whatever its table. */
export interface EntrySnapshot {
  id: string;
  status: EntryStatus;
  /** Business date of the entry (sale date, expense date...). Decides its accounting month. */
  entryDate: Date;
  createdById: string;
  /** Short human label for messages and the audit log, e.g. "Sale to Rahim Traders". */
  label?: string;
}

/** Status change written by EntryHandler.transition. Unset fields are left unchanged. */
export interface EntryTransition {
  status: EntryStatus;
  approvedById?: string | null;
  approvedAt?: Date | null;
  rejectReason?: string | null;
  cancelledById?: string | null;
  cancelledAt?: Date | null;
  cancelReason?: string | null;
}

/** Passed to every handler hook. All database work must use ctx.tx. */
export interface EntryContext {
  tx: Tx;
  actor: EntryActor;
  now: Date;
  timeZone: string;
}

/**
 * What a module (sales, stock in, expenses...) provides to plug into the shared approval engine.
 * The engine owns status changes, permissions, period locks, the audit log and the sync queue;
 * a handler only knows its own table and its own side effects.
 */
export interface EntryHandler {
  type: EntryType;
  /** Entity name for the audit log and Google Sheets sync, e.g. "Sale". */
  entity: string;
  /** Google Sheets tab that approved/cancelled rows are copied to (omit for no sync). */
  syncTab?: string;

  load(tx: Tx, id: string): Promise<EntrySnapshot | null>;

  /**
   * Conditional, race-safe status update: `UPDATE ... WHERE id = :id AND status IN (:from)`
   * (Prisma updateMany). Must return the number of rows changed (0 or 1).
   */
  transition(tx: Tx, id: string, from: EntryStatus[], to: EntryTransition): Promise<number>;

  /**
   * Side effects of approval, inside the approval transaction: stock movements, balance updates,
   * invoice number, cost at sale... Throw a UserFacingError to block the approval. The returned
   * JSON is stored in the audit log.
   */
  onApprove?(ctx: EntryContext, entry: EntrySnapshot): Promise<Prisma.InputJsonValue | void>;

  /** Side effects of a rejection (e.g. the entry's linked records follow it), inside the same transaction. */
  onReject?(ctx: EntryContext, entry: EntrySnapshot): Promise<void>;

  /**
   * Reverses the approved effects with counter-entries (never edits or deletes rows). Entries
   * without this hook cannot be cancelled.
   */
  onCancel?(ctx: EntryContext, entry: EntrySnapshot): Promise<Prisma.InputJsonValue | void>;

  /** Entries of this type still PENDING with entryDate in [start, endExclusive). */
  countPendingInRange(tx: Tx, start: Date, endExclusive: Date): Promise<number>;
}
