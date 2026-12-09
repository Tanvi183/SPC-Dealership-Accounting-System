import { XS, buildXlsx, type Cell } from "./xlsx";
import type { Tone } from "./branded-pdf";

/** Branded list report as one Excel sheet (same layout as branded-pdf). Amounts stay real numbers. */
export interface BrandedSheet {
  business: string;
  title: string;
  subtitle?: string;
  generated: string;
  sheetName: string;
  cards: Array<{ label: string; value: number | string }>;
  columns: Array<{ label: string; width: number; kind?: "text" | "muted" | "money" }>;
  rows: Array<{ cells: Array<string | number | null>; tag?: { col: number; tone: Tone }; amountTone?: Tone }>;
  empty: string;
  totals: Array<{ label: string; value: number }>;
}

const TAG: Record<Tone, number> = {
  green: XS.tagAdded,
  red: XS.tagDeducted,
  indigo: XS.tagMoved,
  amber: XS.tagAmber,
  slate: XS.tagSlate,
  ink: XS.tagSlate,
};
const MONEY: Record<Tone, number> = {
  green: XS.moneyGreen,
  red: XS.moneyRed,
  indigo: XS.moneyInk,
  amber: XS.moneyInk,
  slate: XS.moneyMuted,
  ink: XS.moneyInk,
};

const colName = (i: number) => String.fromCharCode(65 + i);

export function buildBrandedXlsx(d: BrandedSheet): Uint8Array {
  const n = d.columns.length;
  const last = colName(n - 1);
  const c = (v: string | number | null, s: number): Cell => ({ v, s });
  const rows: Cell[][] = [];
  const merges: string[] = [];
  const band = (text: string, s: number) => {
    rows.push(Array.from({ length: n }, (_, i) => c(i === 0 ? text : null, s)));
    merges.push(`A${rows.length}:${last}${rows.length}`);
  };

  band(d.business, XS.band);
  band([d.title, d.subtitle, `Generated ${d.generated}`].filter(Boolean).join("   |   "), XS.bandMuted);
  rows.push([]);

  if (d.cards.length) {
    rows.push(d.cards.map((k) => c(k.label.toUpperCase(), XS.cardLabel)));
    rows.push(d.cards.map((k) => c(k.value, typeof k.value === "number" ? XS.cardValue : XS.cardLabel)));
    rows.push([]);
  }

  rows.push(d.columns.map((col) => c(col.label, col.kind === "money" ? XS.brandHeadRight : XS.brandHead)));
  const headerRow = rows.length;
  for (const r of d.rows) {
    rows.push(
      d.columns.map((col, i) => {
        if (r.tag?.col === i) return c(r.cells[i] ?? "", TAG[r.tag.tone]);
        if (col.kind === "money") return c(r.cells[i] ?? null, MONEY[r.amountTone ?? "ink"]);
        return c(r.cells[i] ?? "", col.kind === "muted" ? XS.textMuted : XS.text);
      })
    );
  }
  if (d.rows.length === 0) {
    rows.push([c(d.empty, XS.textMuted)]);
    merges.push(`A${rows.length}:${last}${rows.length}`);
  }
  rows.push([]);
  for (const t of d.totals) {
    const row: Cell[] = Array.from({ length: n }, () => null);
    row[n - 3] = c(t.label, XS.brandTotalLabel);
    row[n - 2] = c(null, XS.brandTotalLabel);
    row[n - 1] = c(t.value, XS.brandTotalMoney);
    rows.push(row);
    merges.push(`${colName(n - 3)}${rows.length}:${colName(n - 2)}${rows.length}`);
  }

  return buildXlsx([{ name: d.sheetName.slice(0, 31), styled: true, rows, merges, cols: d.columns.map((col) => col.width), freezeAt: headerRow + 1 }]);
}
