/** Sq ft per box of 1 means sq ft is not used for this item (the field was left blank). */
export function usesSqft(v: { sqftPerBox: number; unitsPerBox: number }) {
  return v.sqftPerBox !== 1 && v.unitsPerBox > 0;
}

/** The square feet a number of pieces covers. */
export function piecesToSqft(pieces: number, v: { sqftPerBox: number; unitsPerBox: number }) {
  return (pieces * v.sqftPerBox) / v.unitsPerBox;
}

/** At or below the low-stock alert, which is in sq ft for sq-ft items, else in pieces (as lib/ledger lowStockUnit). */
export function atLowStock(v: { stock: number; lowStockLevel: number; sqftPerBox: number; unitsPerBox: number }) {
  return Number((usesSqft(v) ? piecesToSqft(v.stock, v) : v.stock).toFixed(4)) <= v.lowStockLevel;
}

/** Stock in square feet, highlighted next to (inline) or under a piece count. */
export function SqftBadge({ sqft, inline }: { sqft: number; inline?: boolean }) {
  return (
    <span
      className={`${inline ? "ml-2 inline-block align-middle" : "ml-auto mt-1 block w-fit"} whitespace-nowrap rounded-md bg-indigo-50 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-indigo-700 ring-1 ring-indigo-200`}
    >
      {sqft.toLocaleString("en-US", { maximumFractionDigits: 2 })} sq ft
    </span>
  );
}
