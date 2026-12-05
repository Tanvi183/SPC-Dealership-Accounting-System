import { XS, buildXlsx, type Cell } from "./xlsx";

/** Company account statement as a formatted Excel sheet (amounts stay real numbers). */
export interface StatementSheetData {
  business: string;
  currency: string;
  companyName: string;
  details: string[];
  asOf: string;
  period: string;
  summary: Array<{ label: string; value: number | string }>;
  opening: { date: string; balance: number };
  rows: Array<{ date: string; detail: string; purchase: number | null; paid: number | null; balance: number }>;
  totals: { purchase: number; paid: number };
  closing: number;
}

export function buildStatementXlsx(d: StatementSheetData): Uint8Array {
  const c = (v: string | number | null, s: number): Cell => ({ v, s });
  const rows: Cell[][] = [];
  const merges: string[] = [];
  const full = () => merges.push(`A${rows.length}:E${rows.length}`);

  rows.push([c(d.business, XS.title)]);
  full();
  rows.push([c(`Account statement - ${d.companyName}`, XS.heading)]);
  full();
  rows.push([c([...d.details, `As of ${d.asOf}`, `Period ${d.period}`].join("   |   "), XS.muted)]);
  full();
  rows.push([]);

  // Account summary: label across A:B, value in C.
  rows.push([c("ACCOUNT SUMMARY", XS.label)]);
  for (const s of d.summary) {
    rows.push([c(s.label, XS.plain), null, typeof s.value === "number" ? c(s.value, XS.value) : c(s.value, XS.valueText)]);
    merges.push(`A${rows.length}:B${rows.length}`);
  }
  rows.push([]);

  // Transactions.
  rows.push([c("TRANSACTIONS", XS.label)]);
  const cur = d.currency;
  rows.push([c("Date", XS.head), c("Particulars", XS.head), c(`Purchase (${cur})`, XS.headRight), c(`Paid (${cur})`, XS.headRight), c(`Balance (${cur})`, XS.headRight)]);
  const headerRow = rows.length;
  rows.push([c(d.opening.date, XS.openText), c("Opening balance", XS.openText), c(null, XS.openText), c(null, XS.openText), c(d.opening.balance, XS.openBalance)]);
  for (const r of d.rows) {
    rows.push([c(r.date, XS.textMuted), c(r.detail, XS.text), c(r.purchase, XS.money), c(r.paid, XS.money), c(r.balance, XS.balance)]);
  }
  rows.push([c(null, XS.totalLabel), c("Totals", XS.totalLabel), c(d.totals.purchase, XS.totalMoney), c(d.totals.paid, XS.totalMoney), c(d.closing, XS.totalBalance)]);
  rows.push([]);

  // Closing position, highlighted.
  const advance = d.closing < 0;
  rows.push([
    null,
    null,
    c(advance ? "Advance with company" : "Closing balance - you owe", advance ? XS.advanceLabel : XS.owedLabel),
    c(null, advance ? XS.advanceLabel : XS.owedLabel),
    c(Math.abs(d.closing), advance ? XS.advanceMoney : XS.owedMoney),
  ]);
  merges.push(`C${rows.length}:D${rows.length}`);
  rows.push([]);
  rows.push([c(`Balance column: amounts you owe the company; "advance" = paid to the company in advance. Generated ${d.asOf}.`, XS.muted)]);
  full();

  return buildXlsx([{ name: "Statement", styled: true, rows, merges, cols: [14, 52, 18, 18, 22], freezeAt: headerRow + 1 }]);
}
