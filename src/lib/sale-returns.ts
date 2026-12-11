import type { Prisma } from "@prisma/client";
import { Decimal, ZERO, roundMoney, sum } from "@/lib/money";

type Db = Pick<Prisma.TransactionClient, "saleReturnItem" | "saleReturn">;

interface NetLine {
  id: string;
  quantity: Decimal;
  discount: Decimal;
  lineTotal: Decimal;
}

/**
 * Lines as the customer finally kept them: approved returns come off the quantity and the amount
 * (pro rata), and a line that was returned in full is dropped. Returned goods are not shown on the
 * invoice; they stay in the return history.
 */
export function netOfReturns<I extends NetLine>(items: I[], returned: Map<string, Decimal>): I[] {
  return items.flatMap((i) => {
    const back = returned.get(i.id) ?? ZERO;
    if (back.lte(0)) return [i];
    const kept = i.quantity.minus(back);
    if (kept.lte(0)) return [];
    return [{ ...i, quantity: kept, lineTotal: roundMoney(i.lineTotal.times(kept).div(i.quantity)), discount: roundMoney(i.discount.times(kept).div(i.quantity)) }];
  });
}

/** An invoice after approved returns: kept lines, and totals that add up again. */
export async function netOfApprovedReturns<S extends { id: string; items: NetLine[]; subtotal: Decimal; discount: Decimal; total: Decimal }>(
  db: Db,
  sale: S
): Promise<{
  items: S["items"];
  subtotal: Decimal;
  discount: Decimal;
  total: Decimal;
  returnedValue: Decimal;
  hasReturns: boolean;
  /** Pieces returned per sale line (approved returns). */
  returnedQty: Map<string, Decimal>;
}> {
  const [lines, totals] = await Promise.all([
    db.saleReturnItem.groupBy({ by: ["saleItemId"], where: { saleReturn: { saleId: sale.id, status: "APPROVED" } }, _sum: { quantity: true } }),
    db.saleReturn.aggregate({ where: { saleId: sale.id, status: "APPROVED" }, _sum: { total: true } }),
  ]);
  const returnedValue = totals._sum.total ?? ZERO;
  const returnedQty = new Map(lines.map((l) => [l.saleItemId, l._sum.quantity ?? ZERO]));
  if (lines.length === 0) {
    return { items: sale.items, subtotal: sale.subtotal, discount: sale.discount, total: sale.total, returnedValue, hasReturns: false, returnedQty };
  }
  const items = netOfReturns(sale.items, returnedQty);
  const subtotal = sum(items.map((i) => i.lineTotal));
  const total = roundMoney(sale.total.minus(returnedValue));
  // Whatever separates the kept lines from the net total is shown as the discount.
  const discount = Decimal.max(roundMoney(subtotal.minus(total)), ZERO);
  return { items, subtotal, discount, total, returnedValue, hasReturns: true, returnedQty };
}
