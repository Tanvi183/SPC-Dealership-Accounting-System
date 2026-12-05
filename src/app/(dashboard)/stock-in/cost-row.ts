/** One delivery cost (truck fare, unloading...) on the stock-in form; it becomes an expense. */
export interface CostRow {
  key: string;
  categoryId: string;
  amount: string;
  method: "CASH" | "BANK" | "MOBILE";
  payee: string;
}

let costSeq = 0;

/** A blank cost row. Plain module (not "use client") so the server page can prefill rows too. */
export const newCost = (): CostRow => ({ key: `c${Date.now()}-${costSeq++}`, categoryId: "", amount: "", method: "CASH", payee: "" });
