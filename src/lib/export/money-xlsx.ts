import { XS, buildXlsx, type Cell } from "./xlsx";
import type { MoneyPdfRow } from "./money-pdf";

/** Investment & Money history as a branded Excel sheet. Amounts stay real numbers. */
export interface MoneySheetData {
  business: string;
  currency: string;
  generated: string;
  cards: Array<{ label: string; value: number }>;
  rows: Array<Omit<MoneyPdfRow, "amount"> & { amount: number }>;
  totals: Array<{ label: string; value: number }>;
}

const TAG = {
  INVESTMENT: ["Added", XS.tagAdded, XS.moneyGreen],
  WITHDRAWAL: ["Deducted", XS.tagDeducted, XS.moneyRed],
  TRANSFER: ["Moved", XS.tagMoved, XS.moneyInk],
} as const;

export function buildMoneyXlsx(d: MoneySheetData): Uint8Array {
  const c = (v: string | number | null, s: number): Cell => ({ v, s });
  const rows: Cell[][] = [];
  const merges: string[] = [];
  const span = (from: string, to: string) => merges.push(`${from}${rows.length}:${to}${rows.length}`);
  const bandRow = (text: string, s: number) => {
    rows.push([c(text, s), c(null, s), c(null, s), c(null, s), c(null, s), c(null, s)]);
    span("A", "F");
  };

  bandRow(d.business, XS.band);
  bandRow(`Investment & Money - History   |   Generated ${d.generated}`, XS.bandMuted);
  rows.push([]);

  // Summary cards: label over value, in pairs of columns.
  const pairs = [["A", "B"], ["C", "C"], ["D", "D"], ["E", "F"]] as const;
  const labels: Cell[] = [];
  const values: Cell[] = [];
  d.cards.slice(0, 4).forEach((card, i) => {
    const [from, to] = pairs[i]!;
    const at = from.charCodeAt(0) - 65;
    labels[at] = c(card.label.toUpperCase(), XS.cardLabel);
    values[at] = c(card.value, XS.cardValue);
    if (from !== to) {
      labels[at + 1] = c(null, XS.cardLabel);
      values[at + 1] = c(null, XS.cardValue);
    }
  });
  rows.push(labels);
  pairs.forEach(([f, t]) => f !== t && span(f, t));
  rows.push(values);
  pairs.forEach(([f, t]) => f !== t && span(f, t));
  rows.push([]);

  rows.push([c("Date", XS.brandHead), c("Type", XS.brandHead), c("Details", XS.brandHead), c("Note", XS.brandHead), c("By", XS.brandHead), c(`Amount (${d.currency})`, XS.brandHeadRight)]);
  const headerRow = rows.length;
  for (const r of d.rows) {
    const [label, tagStyle, moneyStyle] = TAG[r.kind];
    rows.push([c(r.date, XS.textMuted), c(label, tagStyle), c(r.what, XS.text), c(r.note || "", XS.text), c(r.by, XS.textMuted), c(r.amount, moneyStyle)]);
  }
  if (d.rows.length === 0) {
    rows.push([c("No investments or transfers yet.", XS.textMuted)]);
    span("A", "F");
  }
  rows.push([]);
  for (const t of d.totals) {
    rows.push([null, null, null, c(t.label, XS.brandTotalLabel), c(null, XS.brandTotalLabel), c(t.value, XS.brandTotalMoney)]);
    span("D", "E");
  }

  return buildXlsx([{ name: "History", styled: true, rows, merges, cols: [14, 13, 30, 30, 18, 20], freezeAt: headerRow + 1 }]);
}
