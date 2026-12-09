import { XS, buildXlsx, type Cell } from "./xlsx";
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
  columns: Array<{ label: string; width: number; kind?: "text" | "muted" | "bold" | "money" }>;
  rows: Array<{ cells: Array<string | number | null>; tag?: { col: number; tone: Tone }; amountTone?: Tone }>;
  empty: string;
  totals: Array<{ label: string; value: number; strong?: boolean }>;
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
  const split = Math.max(1, n - 2);
  let r = push(
    Array.from({ length: n }, (_, i) => c(i === 0 ? `${d.business}  ·  ${d.title}` : null, XS.band)),
    34
  );
  merge(0, n - 1, r);
  r = push(
    Array.from({ length: n }, (_, i) => (i === 0 ? c(d.subtitle ?? "", XS.bandMuted) : i === split ? c(`Generated ${d.generated}`, XS.bandRight) : c(null, i < split ? XS.bandMuted : XS.bandRight))),
    22
  );
  merge(0, split - 1, r);
  merge(split, n - 1, r);
  push([], 12);

  // Summary cards: each spans a run of columns, label on top and a big value under it.
  if (d.cards.length) {
    const runs = d.cards.length <= n ? spans(d.columns.map((col) => col.width), d.cards.length) : d.columns.map((_, i) => [i, i] as [number, number]);
    const cards = d.cards.slice(0, runs.length);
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
    push([], 14);
  }

  // Section heading with the entry count.
  const count = `${d.rows.length} ${d.rows.length === 1 ? "entry" : "entries"}`;
  r = push(
    Array.from({ length: n }, (_, i) => (i === 0 ? c(d.section ?? d.title, XS.sectionTitle) : i === n - 1 ? c(count, XS.sectionMeta) : null)),
    24
  );
  merge(0, Math.max(0, n - 2), r);

  push(d.columns.map((col) => c(col.label, col.kind === "money" ? XS.brandHeadRight : XS.brandHead)), 24);
  const headerRow = rows.length;

  d.rows.forEach((row, idx) => {
    const zebra = idx % 2;
    // Wrapped text: grow the row to fit the longest cell for its column width.
    let lines = 1;
    const cells = d.columns.map((col, i) => {
      const v = row.cells[i] ?? null;
      if (row.tag?.col === i) return c(v ?? "", TAG[row.tag.tone]);
      if (col.kind === "money") return c(v, MONEY[row.amountTone ?? "ink"] + zebra);
      // Muted text is a smaller font, so more of it fits on a line.
      if (typeof v === "string") lines = Math.max(lines, Math.ceil((v.length * (col.kind === "muted" ? 0.85 : 1)) / Math.max(4, col.width - 1)));
      return c(v ?? "", TEXT[col.kind ?? "text"] + zebra);
    });
    push(cells, Math.max(22, Math.min(lines, 6) * 15 + 6));
  });
  if (d.rows.length === 0) {
    r = push(Array.from({ length: n }, (_, i) => c(i === 0 ? d.empty : null, XS.rowMuted)), 28);
    merge(0, n - 1, r);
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

  return buildXlsx([
    { name: d.sheetName.slice(0, 31), styled: true, rows, merges, heights, landscape: true, cols: d.columns.map((col) => col.width), freezeAt: headerRow + 1 },
  ]);
}
