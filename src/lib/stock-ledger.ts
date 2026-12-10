import { Prisma, type StockBucket, type StockMovementType } from "@prisma/client";
import type { Tx } from "@/lib/entries/types";
import { InsufficientStockError, UserFacingError, type StockShortage } from "@/lib/errors";
import {
  type Decimal,
  type DecimalLike,
  ZERO,
  dec,
  decimalPlacesOf,
  roundMoney,
  roundQty,
  roundUnitCost,
} from "@/lib/money";

/**
 * The only code that writes stock_movements (System Design 5.1).
 *
 * - Current stock = sum of movements. Rows are created only when an entry is approved (callers
 *   are EntryHandler.onApprove / onCancel), so every row counts.
 * - Append-only: the database rejects UPDATE/DELETE/TRUNCATE (trigger) and enforces the sign of
 *   each movement type (CHECK constraints). Corrections are REVERSAL or ADJUSTMENT rows.
 * - No bucket may go below zero. Variant rows are locked (SELECT ... FOR UPDATE, in id order to
 *   avoid deadlocks) before checking, so two simultaneous approvals cannot both sell the last box.
 */

export interface MovementSource {
  /** Entity of the entry that caused the movement, e.g. "Sale". */
  sourceType: string;
  sourceId: string;
}

export interface NewStockMovement {
  variantId: string;
  /** Batch/lot number; omit or "" for stock that is not batch-tracked. */
  batch?: string | null;
  type: Exclude<StockMovementType, "REVERSAL">;
  bucket: StockBucket;
  /** Signed whole PIECES: + adds stock, - removes it (docs/BUILD_PLAN.md). */
  quantity: DecimalLike;
  /**
   * Cost per piece this movement carries (>= 0, 4 dp): landed cost for STOCK_IN, current average
   * cost for SALE and negative ADJUSTMENT, the sale line's cost for returns.
   */
  unitCost: DecimalLike;
  movementDate: Date;
}

type LedgerTx = Pick<Tx, "$queryRaw" | "stockMovement">;

const POSITIVE_TYPES = new Set<StockMovementType>(["STOCK_IN", "RETURN_GOOD", "RETURN_DAMAGED"]);

function normalizeBatch(batch: string | null | undefined): string {
  return (batch ?? "").trim();
}

function validateUnitCost(value: DecimalLike): Decimal {
  const raw = typeof value === "object" ? value.toString() : value;
  if (decimalPlacesOf(raw) > 4) throw new UserFacingError("Unit cost can have at most 4 decimal places.");
  const c = roundUnitCost(value);
  if (c.isNegative()) throw new UserFacingError("Unit cost cannot be negative.");
  return c;
}

function validateMovement(m: NewStockMovement): Decimal {
  const q = dec(m.quantity);
  if (!q.isInteger()) {
    throw new UserFacingError("Stock is counted in whole pieces: a movement quantity must be a whole number.");
  }
  if (q.isZero()) throw new UserFacingError("A stock movement quantity cannot be zero.");
  if (POSITIVE_TYPES.has(m.type) && q.isNegative()) {
    throw new UserFacingError(`${m.type} movements must add stock (positive quantity).`);
  }
  if (m.type === "SALE" && q.isPositive()) {
    throw new UserFacingError("SALE movements must remove stock (negative quantity).");
  }
  return q;
}

/** Locks the variant rows for the rest of the transaction and returns their SKUs. */
async function lockVariants(tx: Pick<Tx, "$queryRaw">, variantIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(variantIds)].sort();
  if (ids.length === 0) return new Map();
  const rows = await tx.$queryRaw<Array<{ id: string; sku: string }>>`
    SELECT "id", "sku" FROM "variants"
    WHERE "id" IN (${Prisma.join(ids)})
    ORDER BY "id"
    FOR UPDATE`;
  const found = new Map(rows.map((r) => [r.id, r.sku]));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw new UserFacingError(`Unknown product: ${missing.join(", ")}.`);
  }
  return found;
}

const keyOf = (variantId: string, batch: string, bucket: StockBucket) => `${variantId}\u0000${batch}\u0000${bucket}`;

/** Approved balance of one variant/batch/bucket. Inside a transaction, lock the variant first. */
export async function getStockBalance(
  db: Pick<Tx, "stockMovement">,
  variantId: string,
  options: { batch?: string | null; bucket?: StockBucket } = {}
): Promise<Decimal> {
  const result = await db.stockMovement.aggregate({
    where: {
      variantId,
      bucket: options.bucket ?? "SELLABLE",
      ...(options.batch === undefined ? {} : { batch: normalizeBatch(options.batch) }),
    },
    _sum: { quantity: true },
  });
  return roundQty(result._sum.quantity ?? ZERO);
}

export interface StockValuation {
  /** Pieces on hand in the bucket (all batches). */
  quantity: Decimal;
  /** Σ quantity x unit cost, 2 dp. */
  value: Decimal;
  /** Weighted average cost per piece (4 dp), or null when nothing is on hand. */
  averageUnitCost: Decimal | null;
}

/**
 * Weighted average cost of a variant, derived from the ledger (docs/BUILD_PLAN.md "Cost method").
 * Inside an approval transaction, call after the variant row is locked (postStockMovements locks;
 * use lockVariantsForUpdate first when you need the cost before posting).
 */
export async function getStockValuation(
  tx: Pick<Tx, "$queryRaw">,
  variantId: string,
  bucket: StockBucket = "SELLABLE"
): Promise<StockValuation> {
  const rows = await tx.$queryRaw<Array<{ qty: Prisma.Decimal | null; value: Prisma.Decimal | null }>>`
    SELECT SUM("quantity") AS qty, SUM("quantity" * "unit_cost") AS value
    FROM "stock_movements"
    WHERE "variant_id" = ${variantId} AND "bucket" = ${bucket}::"StockBucket"`;
  const quantity = roundQty(rows[0]?.qty ?? ZERO);
  const rawValue = dec(rows[0]?.value ?? ZERO);
  return {
    quantity,
    value: roundMoney(rawValue),
    averageUnitCost: quantity.gt(0) ? roundUnitCost(rawValue.div(quantity)) : null,
  };
}

/** Locks variant rows (id order) for the rest of the transaction; use before reading valuations. */
export async function lockVariantsForUpdate(tx: Pick<Tx, "$queryRaw">, variantIds: string[]): Promise<void> {
  await lockVariants(tx, variantIds);
}

/**
 * Lowest balance a bucket reaches from `from` onwards, given its movements summed per date.
 * A movement dated `from` takes effect for every later date, so a back-dated outflow must fit
 * at its own date AND must not push any later point (e.g. a sale already made) below zero.
 */
export function minBalanceFrom(points: Array<{ date: Date; qty: Decimal }>, from: Date): Decimal {
  const sorted = [...points].sort((a, b) => a.date.getTime() - b.date.getTime());
  // Everything dated on or before `from` is on hand on that day (same-day order is not known).
  let running = sorted.filter((p) => p.date.getTime() <= from.getTime()).reduce((a, p) => a.plus(p.qty), new Prisma.Decimal(0));
  let min = running;
  for (const p of sorted) {
    if (p.date.getTime() <= from.getTime()) continue;
    running = running.plus(p.qty);
    if (running.lt(min)) min = running;
  }
  return min;
}

/**
 * Throws InsufficientStockError if applying the net deltas would take any bucket below zero, on
 * the movement date or at any later date. Variants must already be locked by the caller.
 */
async function assertNoNegativeBalances(
  tx: Pick<Tx, "stockMovement">,
  deltas: Map<string, { variantId: string; batch: string; bucket: StockBucket; net: Decimal; date: Date }>,
  skus: Map<string, string>
): Promise<void> {
  const shortages: StockShortage[] = [];
  for (const d of deltas.values()) {
    if (!d.net.isNegative()) continue;
    const byDate = await tx.stockMovement.groupBy({
      by: ["movementDate"],
      where: { variantId: d.variantId, batch: d.batch, bucket: d.bucket },
      _sum: { quantity: true },
    });
    const available = minBalanceFrom(
      byDate.map((g) => ({ date: g.movementDate, qty: dec(g._sum.quantity ?? 0) })),
      d.date
    );
    if (available.plus(d.net).isNegative()) {
      shortages.push({
        variantId: d.variantId,
        label: skus.get(d.variantId),
        batch: d.batch,
        bucket: d.bucket,
        available: available.toString(),
        required: d.net.negated().toString(),
      });
    }
  }
  if (shortages.length > 0) throw new InsufficientStockError(shortages);
}

/** Posts the stock effect of an approved entry. Must run inside the approval transaction. */
export async function postStockMovements(
  tx: LedgerTx,
  source: MovementSource,
  movements: NewStockMovement[],
  actorId: string
): Promise<number> {
  if (movements.length === 0) {
    throw new UserFacingError("Nothing to post: the entry has no stock lines.");
  }

  const rows = movements.map((m) => ({
    variantId: m.variantId,
    batch: normalizeBatch(m.batch),
    type: m.type,
    bucket: m.bucket,
    quantity: validateMovement(m),
    unitCost: validateUnitCost(m.unitCost),
    movementDate: m.movementDate,
  }));

  const skus = await lockVariants(tx, rows.map((r) => r.variantId));

  const deltas = new Map<string, { variantId: string; batch: string; bucket: StockBucket; net: Decimal; date: Date }>();
  for (const r of rows) {
    const k = keyOf(r.variantId, r.batch, r.bucket);
    const cur = deltas.get(k);
    if (cur) {
      cur.net = cur.net.plus(r.quantity);
      if (r.movementDate < cur.date) cur.date = r.movementDate;
    } else deltas.set(k, { variantId: r.variantId, batch: r.batch, bucket: r.bucket, net: r.quantity, date: r.movementDate });
  }
  await assertNoNegativeBalances(tx, deltas, skus);

  const created = await tx.stockMovement.createMany({
    data: rows.map((r) => ({
      ...r,
      quantity: r.quantity,
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      createdById: actorId,
    })),
  });
  return created.count;
}

/**
 * Cancels the stock effect of an entry by posting an opposite REVERSAL row for each of its
 * movements that has not been reversed yet. Returns how many rows were reversed (0 if the entry
 * never moved stock). The database's unique reversal_of_id stops any movement being reversed twice.
 */
export async function reverseStockMovementsForSource(
  tx: LedgerTx,
  source: MovementSource,
  actorId: string,
  movementDate: Date
): Promise<number> {
  const originals = await tx.stockMovement.findMany({
    where: {
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      type: { not: "REVERSAL" },
      reversedBy: { is: null },
    },
    orderBy: { createdAt: "asc" },
  });
  if (originals.length === 0) return 0;

  const skus = await lockVariants(tx, originals.map((o) => o.variantId));

  const deltas = new Map<string, { variantId: string; batch: string; bucket: StockBucket; net: Decimal; date: Date }>();
  for (const o of originals) {
    const k = keyOf(o.variantId, o.batch, o.bucket);
    const reversal = dec(o.quantity).negated();
    const cur = deltas.get(k);
    if (cur) cur.net = cur.net.plus(reversal);
    else deltas.set(k, { variantId: o.variantId, batch: o.batch, bucket: o.bucket, net: reversal, date: movementDate });
  }
  // e.g. cancelling a stock-in whose boxes were already sold must be refused
  await assertNoNegativeBalances(tx, deltas, skus);

  const created = await tx.stockMovement.createMany({
    data: originals.map((o) => ({
      variantId: o.variantId,
      batch: o.batch,
      type: "REVERSAL" as const,
      bucket: o.bucket,
      quantity: dec(o.quantity).negated(),
      // Same cost as the original, so a cancellation removes exactly the value it added.
      unitCost: o.unitCost,
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      reversalOfId: o.id,
      movementDate,
      createdById: actorId,
    })),
  });
  return created.count;
}

/**
 * Replaces the stock effect of an approved entry that the Admin corrected (e.g. a stock-in with
 * the wrong quantity): every movement of the source not reversed yet gets an opposite REVERSAL
 * row (at its own date and cost), then the corrected movements are posted. History is kept: the
 * old rows stay, cancelled out by their reversals.
 *
 * The check is on the combined change, so a delivery whose pieces were partly sold can still be
 * corrected, as long as no bucket ends up below zero at any date (e.g. lowering it below what was
 * already sold is refused). Returns how many rows were reversed and posted.
 */
export async function replaceStockMovementsForSource(
  tx: LedgerTx,
  source: MovementSource,
  movements: NewStockMovement[],
  actorId: string
): Promise<{ reversed: number; posted: number }> {
  if (movements.length === 0) {
    throw new UserFacingError("Nothing to post: the entry has no stock lines.");
  }
  const originals = await tx.stockMovement.findMany({
    where: {
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      type: { not: "REVERSAL" },
      reversedBy: { is: null },
    },
    orderBy: { createdAt: "asc" },
  });
  const rows = movements.map((m) => ({
    variantId: m.variantId,
    batch: normalizeBatch(m.batch),
    type: m.type,
    bucket: m.bucket,
    quantity: validateMovement(m),
    unitCost: validateUnitCost(m.unitCost),
    movementDate: m.movementDate,
  }));

  const skus = await lockVariants(tx, [...originals.map((o) => o.variantId), ...rows.map((r) => r.variantId)]);

  // Every dated change per bucket: the reversals (minus) and the corrected rows (plus).
  const changes = new Map<string, { variantId: string; batch: string; bucket: StockBucket; points: Array<{ date: Date; qty: Decimal }> }>();
  const add = (variantId: string, batch: string, bucket: StockBucket, date: Date, qty: Decimal) => {
    const k = keyOf(variantId, batch, bucket);
    const cur = changes.get(k) ?? { variantId, batch, bucket, points: [] };
    cur.points.push({ date, qty });
    changes.set(k, cur);
  };
  for (const o of originals) add(o.variantId, o.batch, o.bucket, o.movementDate, dec(o.quantity).negated());
  for (const r of rows) add(r.variantId, r.batch, r.bucket, r.movementDate, r.quantity);

  const shortages: StockShortage[] = [];
  for (const c of changes.values()) {
    // Only a change that takes stock away (at some date) can push a balance below zero.
    if (!c.points.some((p) => p.qty.isNegative())) continue;
    const byDate = await tx.stockMovement.groupBy({
      by: ["movementDate"],
      where: { variantId: c.variantId, batch: c.batch, bucket: c.bucket },
      _sum: { quantity: true },
    });
    const history = byDate.map((g) => ({ date: g.movementDate, qty: dec(g._sum.quantity ?? 0) }));
    const from = new Date(Math.min(...c.points.map((p) => p.date.getTime())));
    const lowest = minBalanceFrom([...history, ...c.points], from);
    if (lowest.isNegative()) {
      const net = c.points.reduce((a, p) => a.plus(p.qty), ZERO);
      const available = minBalanceFrom(history, from);
      shortages.push({
        variantId: c.variantId,
        label: skus.get(c.variantId),
        batch: c.batch,
        bucket: c.bucket,
        available: available.toString(),
        required: (net.isNegative() ? net.negated() : available.minus(lowest)).toString(),
      });
    }
  }
  if (shortages.length > 0) throw new InsufficientStockError(shortages);

  const reversed = originals.length
    ? (
        await tx.stockMovement.createMany({
          data: originals.map((o) => ({
            variantId: o.variantId,
            batch: o.batch,
            type: "REVERSAL" as const,
            bucket: o.bucket,
            quantity: dec(o.quantity).negated(),
            unitCost: o.unitCost,
            sourceType: source.sourceType,
            sourceId: source.sourceId,
            reversalOfId: o.id,
            movementDate: o.movementDate,
            createdById: actorId,
          })),
        })
      ).count
    : 0;
  const posted = (
    await tx.stockMovement.createMany({
      data: rows.map((r) => ({ ...r, sourceType: source.sourceType, sourceId: source.sourceId, createdById: actorId })),
    })
  ).count;
  return { reversed, posted };
}

/**
 * Pieces per box is frozen once a variant has stock movements: the ledger holds pieces, so a new
 * box size would silently change how many boxes are on the shelf. Returns the reason, or null when
 * the change is allowed. Fixing a legacy invalid value (fractional or below 1) is always allowed.
 */
export async function unitsPerBoxChangeBlocked(
  db: Pick<Prisma.TransactionClient, "stockMovement">,
  variantId: string,
  current: Prisma.Decimal | string | number,
  next: Prisma.Decimal | string | number
): Promise<string | null> {
  const cur = new Prisma.Decimal(current);
  if (cur.equals(new Prisma.Decimal(next))) return null;
  if (!cur.isInteger() || cur.lt(1)) return null;
  const moved = await db.stockMovement.count({ where: { variantId } });
  if (moved === 0) return null;
  return `Pieces per box cannot change after stock has moved for this product (${moved} ledger rows). Archive it and create a new product with the new box size instead.`;
}
