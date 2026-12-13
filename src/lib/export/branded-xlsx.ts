import { XS, buildXlsx, type Cell, type Sheet } from "./xlsx";
import type { Tone } from "./branded-pdf";

/** Branded list report as one Excel sheet (same layout as branded-pdf). Amounts stay real numbers. */
export interface BrandedSheet {
  business: string;
  title: string;
  subtitle?: string;
  generated: string;
  sheetName: string;
  /** Numbers are shown as money; pass counts and names as text. */
  cards: Array<{ label: string; value: number | string }>;
  /** Table heading above the rows (defaults to the title). */
  section?: string;
  /** money: bold amount; amount: regular-weight money (reports); int / decimal: quantities. */
  columns: Array<{ label: string; width: number; kind?: "text" | "muted" | "bold" | "money" | "amount" | "int" | "decimal" | "date" }>;
  /** strong: a key line (e.g. Net profit), shown like the total row. Date cells are Excel date serials. */
  rows: Array<{ cells: Array<string | number | null>; tag?: { col: number; tone: Tone }; amountTone?: Tone; strong?: boolean }>;
  /** Show "N entries" above the table (default true; off for statements like Profit & loss). */
  showCount?: boolean;
  empty: string;
  /** More tables after the first one, with the same columns (e.g. the dashboard summary). */
  more?: Array<{ section: string; rows: BrandedSheet["rows"]; empty: string }>;
  totals: Array<{ label: string; value: number; strong?: boolean }>;
  /** A bold total row right under the table, one value per column (reports). */
  totalsRow?: Array<string | number | null>;
}

const NUMERIC = new Set(["money", "amount", "int", "decimal"]);
const NUM_STYLE = { amount: XS.rowAmount, int: XS.rowInt, decimal: XS.rowDec, date: XS.rowDate } as const;
const TOT_STYLE = { amount: XS.totRowAmount, money: XS.totRowAmount, int: XS.totRowInt, decimal: XS.totRowDec } as const;

const TAG: Record<Tone, number> = {
  green: XS.tagAdded,
  red: XS.tagDeducted,
  indigo: XS.tagMoved,
  amber: XS.tagAmber,
  slate: XS.tagSlate,
  ink: XS.tagSlate,
};
const MONEY: Record<Tone, number> = {
  green: XS.rowMoneyGreen,
  red: XS.rowMoneyRed,
  indigo: XS.rowMoneyInk,
  amber: XS.rowMoneyInk,
  slate: XS.rowMoneyMuted,
  ink: XS.rowMoneyInk,
};
const TEXT = { text: XS.rowText, muted: XS.rowMuted, bold: XS.rowBold } as const;

const colName = (i: number) => String.fromCharCode(65 + i);

/** Splits the columns into k runs of about equal total width (at least one column each). */
function spans(widths: number[], k: number): Array<[number, number]> {
  const n = widths.length;
  const total = widths.reduce((a, w) => a + w, 0);
  const cum: number[] = [];
  widths.reduce((a, w, i) => (cum[i] = a + w), 0);
  const out: Array<[number, number]> = [];
  let start = 0;
  for (let i = 1; i < k; i++) {
    const target = (total * i) / k;
    // Last column of this run: closest edge to the target, leaving a column for each run after it.
    let end = start;
    for (let col = start; col <= n - 1 - (k - i); col++) if (Math.abs(cum[col]! - target) < Math.abs(cum[end]! - target)) end = col;
    out.push([start, end]);
    start = end + 1;
  }
  out.push([start, n - 1]);
  return out;
}

export function buildBrandedXlsx(d: BrandedSheet): Uint8Array {
  return buildXlsx([brandedSheet(d)]);
}

/** The branded layout as one sheet, so several can go in one workbook (e.g. all reports). */
export function brandedSheet(d: BrandedSheet): Sheet {
  const n = d.columns.length;
  const c = (v: string | number | null, s: number): Cell => ({ v, s });
  const rows: Cell[][] = [];
  const heights: Array<number | undefined> = [];
  const merges: string[] = [];
  const push = (row: Cell[], height?: number) => {
    rows.push(row);
    heights[rows.length - 1] = height;
    return rows.length; // 1-based row number
  };
  const merge = (from: number, to: number, row: number) => {
    if (to > from) merges.push(`${colName(from)}${row}:${colName(to)}${row}`);
  };

  // Letterhead: business + report title, then filters on the left and the date on the right.
  let r = push(
    Array.from({ length: n }, (_, i) => c(i === 0 ? `${d.business}  ·  ${d.title}` : null, XS.band)),
    34
  );
  merge(0, n - 1, r);
  // The date takes as many right-hand columns as it needs (10pt text is ~0.85 of a width unit).
  const generated = `Generated ${d.generated}`;
  const widths = d.columns.map((col) => col.width);
  const fits = (text: string, w: number) => w >= text.length * 0.85 + 3;
  let split = n;
  let right = 0;
  while (split > 1 && !fits(generated, right)) right += widths[--split]!;
  const left = widths.slice(0, split).reduce((a, w) => a + w, 0);
  if (fits(generated, right) && fits(d.subtitle ?? "", left)) {
    r = push(
      Array.from({ length: n }, (_, i) => (i === 0 ? c(d.subtitle ?? "", XS.bandMuted) : i === split ? c(generated, XS.bandRight) : c(null, i < split ? XS.bandMuted : XS.bandRight))),
      22
    );
    merge(0, split - 1, r);
    merge(split, n - 1, r);
  } else {
    // Narrow sheet: filters and date on their own lines, so neither is cut off.
    for (const [text, h] of [[d.subtitle ?? "", 20], [generated, 20]] as const) {
      r = push(Array.from({ length: n }, (_, i) => c(i === 0 ? text : null, XS.bandMuted)), h);
      merge(0, n - 1, r);
    }
  }
  push([], 12);

  // Summary cards, four to a row: each spans a run of columns, label on top and a big value under it.
  // Four cards side by side need four columns; narrower sheets show them two to a row.
  const per = Math.min(d.cards.length, n >= 4 ? 4 : Math.min(2, n));
  const runs = per ? spans(d.columns.map((col) => col.width), per) : [];
  for (let start = 0; start < d.cards.length; start += per) {
    const cards = d.cards.slice(start, start + per);
    const labels: Cell[] = Array.from({ length: n }, () => null);
    const values: Cell[] = Array.from({ length: n }, () => null);
    cards.forEach((k, i) => {
      const [from, to] = runs[i]!;
      const valueStyle = typeof k.value === "number" ? XS.cardBoxMoney : XS.cardBoxText;
      for (let col = from; col <= to; col++) {
        labels[col] = c(col === from ? k.label.toUpperCase() : null, XS.cardBoxLabel);
        values[col] = c(col === from ? k.value : null, valueStyle);
      }
    });
    const lr = push(labels, 22);
    const vr = push(values, 30);
    cards.forEach((_, i) => {
      const [from, to] = runs[i]!;
      merge(from, to, lr);
      merge(from, to, vr);
    });
    push([], 8);
  }
  if (d.cards.length) push([], 8);

  let headerRow = 0;
  const sections = [{ section: d.section ?? d.title, rows: d.rows, empty: d.empty }, ...(d.more ?? [])];
  sections.forEach((s, si) => {
    if (si > 0) push([], 16);
    // Section heading, with the entry count on single-table reports.
    const count = d.more || d.showCount === false ? null : `${s.rows.length} ${s.rows.length === 1 ? "entry" : "entries"}`;
    r = push(
      Array.from({ length: n }, (_, i) => (i === 0 ? c(s.section, XS.sectionTitle) : i === n - 1 && count ? c(count, XS.sectionMeta) : null)),
      24
    );
    merge(0, Math.max(0, n - 2), r);
    push(d.columns.map((col) => c(col.label, NUMERIC.has(col.kind ?? "text") ? XS.brandHeadRight : XS.brandHead)), 24);
    if (si === 0) headerRow = rows.length;
    addRows(s.rows, s.empty);
  });

  function addRows(list: BrandedSheet["rows"], empty: string) {
    list.forEach((row, idx) => {
      const zebra = idx % 2;
      // Wrapped text: grow the row to fit the longest cell for its column width.
      let lines = 1;
      const cells = d.columns.map((col, i) => {
        const v = row.cells[i] ?? null;
        if (row.tag?.col === i) return c(v ?? "", TAG[row.tag.tone]);
        if (row.strong) return c(v ?? "", col.kind && col.kind in TOT_STYLE ? TOT_STYLE[col.kind as keyof typeof TOT_STYLE] : XS.totRowText);
        if (col.kind === "money") return c(v, MONEY[row.amountTone ?? "ink"] + zebra);
        if (col.kind === "amount" || col.kind === "int" || col.kind === "decimal" || col.kind === "date") return c(typeof v === "number" && Object.is(v, -0) ? 0 : v, NUM_STYLE[col.kind] + zebra);
        // Muted text is a smaller font, so more of it fits on a line.
        if (typeof v === "string") lines = Math.max(lines, Math.ceil((v.length * (col.kind === "muted" ? 0.85 : 1)) / Math.max(4, col.width - 1)));
        return c(v ?? "", TEXT[col.kind ?? "text"] + zebra);
      });
      push(cells, Math.max(22, Math.min(lines, 6) * 15 + 6));
    });
    if (list.length === 0) {
      const er = push(Array.from({ length: n }, (_, i) => c(i === 0 ? empty : null, XS.rowMuted)), 26);
      merge(0, n - 1, er);
    }
    if (d.totalsRow && list.length && list === d.rows) {
      push(
        d.columns.map((col, i) => {
          const v = d.totalsRow![i] ?? null;
          const kind = col.kind ?? "text";
          return kind in TOT_STYLE ? c(v, TOT_STYLE[kind as keyof typeof TOT_STYLE]) : c(v ?? "", XS.totRowText);
        }),
        26
      );
    }
  }

  // Totals box under the last columns.
  if (d.totals.length) {
    push([], 14);
    const from = Math.max(0, n - 3);
    d.totals.forEach((t) => {
      const strong = Boolean(t.strong);
      const row: Cell[] = Array.from({ length: n }, () => null);
      for (let col = from; col < n - 1; col++) row[col] = c(col === from ? t.label : null, strong ? XS.totLabelStrong : XS.totLabel);
      row[n - 1] = c(t.value, strong ? XS.totValueStrong : XS.totValue);
      r = push(row, strong ? 26 : 22);
      merge(from, n - 2, r);
    });
  }

  return { name: d.sheetName.slice(0, 31), styled: true, rows, merges, heights, landscape: true, cols: d.columns.map((col) => col.width), freezeAt: d.more ? 0 : headerRow + 1 };
}
